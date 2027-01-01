import { resolveHouseholdId } from "../_shared/household.ts";
import { fetchAllPages } from "../_shared/pagination.ts";
import { isAuthorizedCronRequest } from "./auth.ts";
import { recordNotificationFailure } from "../_shared/notificationFailures.ts";
import { isWasteDigestDue, localMidnightToInstant, zonedNow } from "./date.ts";
import { buildWasteDigestMessage, resolveWasteDigestLanguage } from "./digestText.ts";
import {
  computeNextWasteStreak,
  shouldEvaluateWasteWeek,
  type WasteStreakState,
  skippedWasteWeeks,
} from "./streak.ts";
import {
  computeWeeklyWasteDigest,
  countWasteInWeek,
  targetWeekStartDateString,
} from "./weeklyDigest.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

interface WasteDigestPreference {
  user_id: string;
  push_enabled: boolean;
  email_enabled: boolean;
  email_address: string | null;
  notify_at: string | null;
  timezone: string | null;
}

interface PushSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface WasteItemRow {
  name: string;
  deleted_at: string;
}

export const handler = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (!isAuthorizedCronRequest(req, Deno.env.get("CRON_SECRET"))) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const resendFrom = Deno.env.get("RESEND_FROM_ADDRESS") ?? "housekeeper <noreply@example.com>";

  // #834と同じ理由(lazy dynamic import)。プリフライト/cron認証テストなど、この行に
  // 到達しないテストで静的importが要求するネットワークアクセスを避ける。
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // send-expiry-notifications と同じ方針: pg_cron からの定期実行
  // (?scheduled=true, 日〜火曜(UTC)に毎時実行)では、そのユーザーのtimezone基準で
  // 「月曜」かつ notify_at の「時」に一致する場合のみ送信し(#1378)、対象週の重複評価を
  // waste_streaks.last_evaluated_week で防ぐ。手動呼び出しは即時送信する。
  const scheduled = new URL(req.url).searchParams.get("scheduled") === "true";

  let prefs: WasteDigestPreference[];
  try {
    prefs = await fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from("notification_preferences")
        .select("user_id, push_enabled, email_enabled, email_address, notify_at, timezone")
        .eq("waste_digest_enabled", true)
        .order("user_id", { ascending: true })
        .range(from, to);
      if (error) throw error;
      return (data ?? []) as WasteDigestPreference[];
    });
  } catch (error) {
    console.error("Failed to fetch preferences:", error);
    const message = error instanceof Error ? error.message : "Unknown error";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const now = new Date();

  const results = await Promise.allSettled(
    prefs.map(async (pref) => {
      const timezone = pref.timezone ?? "Asia/Tokyo";
      const zoned = zonedNow(timezone, now);

      if (scheduled && !isWasteDigestDue(zoned, pref.notify_at)) return;

      // #1378: 対象週は利用者のタイムゾーンでの暦日を基準に決める。UTC の現在時刻を
      // 使うと、JST の月曜朝(=UTC の日曜)に 1 週前の週を対象にしてしまう。
      const weekReference = zoned.localDate;
      const targetWeekStart = targetWeekStartDateString(weekReference);

      // #1210: items / consumption_logs は世帯単位で共有されるため、作成者(user_id)
      // ではなく世帯で絞る。ストリーク(waste_streaks)等の通知状態は従来どおり user_id 単位。
      const householdId = await resolveHouseholdId(
        (userId) =>
          supabase
            .from("household_members")
            .select("household_id")
            .eq("user_id", userId)
            .maybeSingle(),
        pref.user_id,
      );
      if (!householdId) return;

      // spec(waste-reduction-dashboard.md エラー処理節)の「直近の消費ログが無い
      // (新規ユーザー等)場合はダイジェスト送信をスキップする」は、消費ログ
      // (consumption_logs)そのものの有無を指す。廃棄アイテムが0件のユーザー
      // (=廃棄ゼロを継続中のユーザー)は本来称えるべき対象であり、ここでスキップ
      // してはならない(#1044)。
      const { data: consumptionLogRows, error: consumptionLogsError } = await supabase
        .from("consumption_logs")
        .select("id")
        .eq("household_id", householdId)
        .limit(1);
      if (consumptionLogsError) {
        console.error(
          "Failed to check consumption_logs for user",
          pref.user_id,
          consumptionLogsError,
        );
        return;
      }
      if ((consumptionLogRows ?? []).length === 0) return;

      // #925: 対象ユーザーの廃棄アイテム(items.deletion_reason = 'expired_waste')を
      // 全件取得する（useWasteStats/fetchAllWasteItemsと同じ方針。日付範囲での
      // 絞り込みはしない）。0件でもストリーク評価・ダイジェスト送信は継続する。
      let wasteItems: WasteItemRow[];
      try {
        wasteItems = await fetchAllPages(async (from, to) => {
          const { data, error } = await supabase
            .from("items")
            .select("name, deleted_at")
            .eq("household_id", householdId)
            .eq("deletion_reason", "expired_waste")
            .not("deleted_at", "is", null)
            .order("id", { ascending: true })
            .range(from, to);
          if (error) throw error;
          return (data ?? []) as WasteItemRow[];
        });
      } catch (error) {
        console.error("Failed to fetch waste items for user", pref.user_id, error);
        return;
      }

      const { data: streakRow, error: streakReadError } = await supabase
        .from("waste_streaks")
        .select("current_streak_weeks, longest_streak_weeks, last_evaluated_week")
        .eq("user_id", pref.user_id)
        .maybeSingle();
      if (streakReadError) {
        // A transient read failure must not be treated as "no streak row yet"
        // (prevStreak defaulting to {0, 0} below) — that would silently reset
        // a user's real streak back to 0 once the upsert below runs. Skip this
        // user for this run instead; nothing has been written yet, so the next
        // scheduled run retries safely.
        console.error("Failed to read waste_streaks for user", pref.user_id, streakReadError);
        return;
      }
      const prevStreak: WasteStreakState = {
        current_streak_weeks: streakRow?.current_streak_weeks ?? 0,
        longest_streak_weeks: streakRow?.longest_streak_weeks ?? 0,
      };
      const lastEvaluatedWeek: string | null = streakRow?.last_evaluated_week ?? null;

      // 対象週が既に評価済みなら、ストリークは二度と再評価・再書き込みしない
      // (spec「複数デバイスでの二重カウント防止」と同じ理由 — 手動呼び出しの
      // 繰り返し実行で二重カウントしてはならない)。定期実行(scheduled)はここで
      // 送信自体もスキップして重複送信を防ぐが、手動呼び出しは既存のストリーク値の
      // まま(再インクリメントせず)ダイジェスト送信のみ行う(即時再送のテスト・
      // デバッグ用途、#827の「手動呼び出しは常に送信する」と同じ考え方)。
      const alreadyEvaluatedThisWeek = !shouldEvaluateWasteWeek(lastEvaluatedWeek, targetWeekStart);
      if (scheduled && alreadyEvaluatedThisWeek) return;

      // #1396: 週の境界は利用者のタイムゾーンの「月曜 0 時」。UTC の 0 時で区切ると、
      // 送信直後〜UTC の月曜 0 時の廃棄がどの週にも数えられなかった。
      const toInstant = (localMidnight: Date) => localMidnightToInstant(timezone, localMidnight);
      const digest = computeWeeklyWasteDigest(wasteItems, weekReference, toInstant);

      // ストリーク評価は対象週ごとに1回だけ・週次バッチ実行時のみ更新し、
      // クライアント側では再計算しない(spec「やらないこと」、複数デバイスでの
      // 二重カウント防止)。実送信の成否とは独立して更新する(通知チャネル未設定でも
      // 実際の廃棄行動の記録は継続する)。
      let nextStreak = prevStreak;
      if (!alreadyEvaluatedThisWeek) {
        // #1563: 評価されなかった週も廃棄の記録から数え直す。飛ばして加算すると、
        // その間に廃棄があっても「連続」が続いてしまう。
        const skippedWeekCounts = skippedWasteWeeks(lastEvaluatedWeek, targetWeekStart).map(
          (week) => countWasteInWeek(wasteItems, week, toInstant),
        );
        nextStreak = [...skippedWeekCounts, digest.currentWeekCount].reduce(
          computeNextWasteStreak,
          prevStreak,
        );
        const { error: streakError } = await supabase.from("waste_streaks").upsert({
          user_id: pref.user_id,
          current_streak_weeks: nextStreak.current_streak_weeks,
          longest_streak_weeks: nextStreak.longest_streak_weeks,
          last_evaluated_week: targetWeekStart,
        });
        if (streakError) {
          console.error("Failed to update waste_streaks for user", pref.user_id, streakError);
        }
      }

      const { data: userSettings } = await supabase
        .from("user_settings")
        .select("language")
        .eq("user_id", pref.user_id)
        .maybeSingle();
      const language = resolveWasteDigestLanguage(userSettings?.language);
      const message = buildWasteDigestMessage(language, {
        currentWeekCount: digest.currentWeekCount,
        changePercent: digest.changePercent,
        topWasted: digest.topWasted,
        streakWeeksAfterUpdate: nextStreak.current_streak_weeks,
      });

      // Send push notifications
      if (pref.push_enabled) {
        const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
        const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
        const vapidSubject = Deno.env.get("VAPID_SUBJECT");

        if (vapidPublicKey && vapidPrivateKey && vapidSubject) {
          // #834と同じ理由(lazy dynamic import)。
          const { default: webpush } = await import("npm:web-push@3");
          webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

          const { data: subs, error: subsError } = await supabase
            .from("push_subscriptions")
            .select("id, endpoint, p256dh, auth")
            .eq("user_id", pref.user_id);

          if (subsError) {
            console.error("Failed to fetch push_subscriptions:", subsError);
            await recordNotificationFailure(
              (failure) => supabase.from("notification_failures").insert(failure),
              {
                user_id: pref.user_id,
                notification_type: "waste_digest",
                channel: "push",
                failure_code: "push_subscriptions_unavailable",
              },
            );
          } else {
            const subscriptions = (subs ?? []) as PushSubscription[];
            const outcomes = await Promise.all(
              subscriptions.map(async (sub) => {
                try {
                  await webpush.sendNotification(
                    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                    JSON.stringify({ title: message.title, body: message.body }),
                  );
                  return true;
                } catch (err: unknown) {
                  const status = (err as { statusCode?: number }).statusCode;
                  if (status === 410 || status === 404) {
                    await supabase.from("push_subscriptions").delete().eq("id", sub.id);
                  }
                  console.error("Push failed:", err);
                  return false;
                }
              }),
            );
            if (outcomes.length === 0 || outcomes.some((delivered) => !delivered)) {
              await recordNotificationFailure(
                (failure) => supabase.from("notification_failures").insert(failure),
                {
                  user_id: pref.user_id,
                  notification_type: "waste_digest",
                  channel: "push",
                  failure_code:
                    outcomes.length === 0 ? "push_no_subscriptions" : "push_delivery_failed",
                },
              );
            }
          }
        } else {
          console.warn("VAPID secrets not configured, skipping push for user", pref.user_id);
          await recordNotificationFailure(
            (failure) => supabase.from("notification_failures").insert(failure),
            {
              user_id: pref.user_id,
              notification_type: "waste_digest",
              channel: "push",
              failure_code: "push_config_missing",
            },
          );
        }
      }

      // Send email notifications via Resend
      if (pref.email_enabled) {
        if (!pref.email_address) {
          await recordNotificationFailure(
            (failure) => supabase.from("notification_failures").insert(failure),
            {
              user_id: pref.user_id,
              notification_type: "waste_digest",
              channel: "email",
              failure_code: "email_address_missing",
            },
          );
        } else if (!resendApiKey) {
          await recordNotificationFailure(
            (failure) => supabase.from("notification_failures").insert(failure),
            {
              user_id: pref.user_id,
              notification_type: "waste_digest",
              channel: "email",
              failure_code: "email_config_missing",
            },
          );
        } else {
          try {
            const res = await fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${resendApiKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                from: resendFrom,
                to: pref.email_address,
                subject: message.emailSubject,
                text: message.emailBody,
              }),
            });
            if (!res.ok) {
              console.error("Email send failed:", await res.text());
              await recordNotificationFailure(
                (failure) => supabase.from("notification_failures").insert(failure),
                {
                  user_id: pref.user_id,
                  notification_type: "waste_digest",
                  channel: "email",
                  failure_code: "email_delivery_failed",
                },
              );
            }
          } catch (error) {
            console.error("Email send failed", error);
            await recordNotificationFailure(
              (failure) => supabase.from("notification_failures").insert(failure),
              {
                user_id: pref.user_id,
                notification_type: "waste_digest",
                channel: "email",
                failure_code: "email_delivery_failed",
              },
            );
          }
        }
      }
    }),
  );

  const errors = results.filter((r) => r.status === "rejected");
  if (errors.length > 0) {
    console.error("Some waste digests failed:", errors);
  }

  return new Response(
    JSON.stringify({
      processed: prefs.length,
      errors: errors.length,
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
};

if (import.meta.main) Deno.serve(handler);
