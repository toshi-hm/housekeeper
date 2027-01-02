import { selectWarrantyItems, type WarrantyItemRow } from "./warrantySelection.ts";
import { fetchAllPages } from "../_shared/pagination.ts";
import { resolveHouseholdId } from "../_shared/household.ts";
import { type ItemType } from "../_shared/itemType.ts";
import { isAuthorizedCronRequest } from "./auth.ts";
import { buildMergedNotificationContent, type ExpiryType, isSupportedLanguage } from "./content.ts";
import { zonedDateString, zonedNow } from "./date.ts";
import { shouldClaimNotificationSlot, wasAnyPushDelivered } from "./deliveryClaim.ts";
import { buildNotificationTargetUrl } from "./notificationUrl.ts";
import { selectExpiringItems } from "./expiringSelection.ts";
import { type OpenedAlertItemRow, selectOpenedAlertItems } from "./openedAlertSelection.ts";
import {
  filterNotificationItems,
  isScheduledNotificationHour,
  notificationItemKey,
  notificationHandlerDependencies,
  type NotificationHandlerDependencies,
  type ScheduledAttempt,
} from "../_shared/scheduledNotificationRetry.ts";
import { recordNotificationFailure } from "../_shared/notificationFailures.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

interface NotificationPreference {
  user_id: string;
  push_enabled: boolean;
  email_enabled: boolean;
  email_address: string | null;
  threshold_days: number;
  warranty_enabled: boolean;
  notify_at: string | null;
  timezone: string | null;
}

interface PushSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface ExpiringItem {
  id: string;
  name: string;
  expiry_date: string;
  // #714: 「賞味期限」(品質の目安) と「消費期限」(安全性の目安) の区別。
  // null = 未設定（区別なし、既存アイテム）で従来通りの一律の通知文言のまま扱う。
  expiry_type: ExpiryType;
  // #937: 実効種別（食料品/日用品）を解決するための元データ。カテゴリを後から
  // 日用品へ切り替えた既存アイテムは expiry_date が DB に残ったままになるため、
  // 通知対象からは除外する（ダッシュボード側の dropExpiryForDailyGoods と同様）。
  item_type: ItemType | null;
  // #1413: アーカイブ・削除済みのアイテムを通知しないために取得する。
  deleted_at: string | null;
  categories: { kind: ItemType | null } | null;
}

export const handler = async (
  req: Request,
  deps: NotificationHandlerDependencies = notificationHandlerDependencies,
): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (!isAuthorizedCronRequest(req, deps.env("CRON_SECRET"))) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = deps.env("SUPABASE_URL")!;
  const supabaseServiceKey = deps.env("SUPABASE_SERVICE_ROLE_KEY")!;
  const resendApiKey = deps.env("RESEND_API_KEY");
  const resendFrom = deps.env("RESEND_FROM_ADDRESS") ?? "housekeeper <noreply@example.com>";

  // #834: lazy dynamic import (not a static top-level import) so importing
  // this module in tests doesn't require network access to esm.sh just to
  // resolve a handler that never reaches this line (e.g. preflight/cron-auth
  // tests) — matches the pattern already used by subscribe-push/image-proxy.
  const supabase = await deps.createClient(supabaseUrl, supabaseServiceKey);

  // pg_cron からの定期実行（?scheduled=true）では、ユーザーごとの notify_at を
  // そのユーザーの timezone（#660、未設定時は Asia/Tokyo）で解釈した時刻に
  // 一致する場合に送信し、全チャネル失敗時だけ同日の次の2時間に再試行する。
  // notification_logs と専用の試行予約で 1 日 1 通に制限する。
  // 手動呼び出し（クエリなし）では従来どおり全有効ユーザーへ即時送信する。
  const scheduled = new URL(req.url).searchParams.get("scheduled") === "true";

  // Fetch all users with notifications enabled.
  // #787: mirrors the #669/#695 fix — a single unbounded select silently
  // truncates once the number of opted-in users exceeds PostgREST's row cap
  // (default 1000, see supabase/config.toml's `api.max_rows`), so page
  // through with fetchAllPages instead.
  let prefs: NotificationPreference[];
  try {
    prefs = await fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from("notification_preferences")
        .select(
          "user_id, push_enabled, email_enabled, email_address, threshold_days, notify_at, timezone, warranty_enabled",
        )
        .or("push_enabled.eq.true,email_enabled.eq.true")
        .order("user_id", { ascending: true })
        .range(from, to);
      if (error) throw error;
      return (data ?? []) as NotificationPreference[];
    });
  } catch (error) {
    console.error("Failed to fetch preferences:", error);
    const message = error instanceof Error ? error.message : "Unknown error";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const results = await Promise.allSettled(
    prefs.map(async (pref) => {
      const timezone = pref.timezone ?? "Asia/Tokyo";
      const now = deps.now();
      const zoned = zonedNow(timezone, now);

      // 定期実行時は、ユーザーが設定した通知時刻(そのユーザーのtimezone基準)の
      // 指定時・同日の次の2時間だけ候補を確認する。後者は失敗済み試行だけ予約可能。
      const notifyHour = pref.notify_at ? parseInt(pref.notify_at.split(":")[0], 10) : 8;
      if (scheduled && !isScheduledNotificationHour(notifyHour, zoned.hour)) return;
      const attempt: ScheduledAttempt = {
        p_user_id: pref.user_id,
        p_type: "expiry",
        p_date: zoned.date,
        p_hour: zoned.hour,
        p_notify_hour: notifyHour,
        p_timezone: timezone,
      };

      // Calculate the threshold date (ユーザーのtimezone基準)
      const thresholdStr = zonedDateString(timezone, pref.threshold_days, now);

      // #1210: items は世帯単位で共有されるため、作成者(user_id)ではなく世帯で絞る。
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

      // Fetch expiring/expired items for this user.
      // 下限(gte today)は設けない — 既に期限切れの item も対象に含める（#445）。
      // opened_remaining = 0（開封済み・空）の item は対象外とする（#445）。
      // #787: mirrors the #669/#695 fix — page through with fetchAllPages so
      // a user with more than PostgREST's row cap (default 1000) worth of
      // expiring items isn't silently truncated.
      let items: ExpiringItem[];
      try {
        items = await fetchAllPages(async (from, to) => {
          const { data, error } = await supabase
            .from("items")
            .select("id, name, expiry_date, expiry_type, item_type, deleted_at, categories(kind)")
            .eq("household_id", householdId)
            // #1413: アーカイブ・削除済みのアイテムは通知しない。
            .is("deleted_at", null)
            .not("expiry_date", "is", null)
            .lte("expiry_date", thresholdStr)
            .gt("units", 0)
            .or("opened_remaining.is.null,opened_remaining.neq.0")
            .order("id", { ascending: true })
            .range(from, to);
          if (error) throw error;
          return (data ?? []) as ExpiringItem[];
        });
      } catch (error) {
        console.error("Failed to fetch items for user", pref.user_id, error);
        return;
      }

      // #937: 日用品に切り替え済みのアイテムは対象外にする。
      // #1413: アーカイブ・削除済みのアイテムも対象外にする（selectExpiringItems）。
      items = selectExpiringItems(items);

      // #967: 開封後アラート対象を取得する。expiry_date ベースの期限接近判定とは
      // 独立した条件（opened_at からの経過日数 vs 開封後使用推奨日数）なので別
      // クエリで取得し、通知本文の別セクションとしてマージする（同じユーザーに
      // 1日2通は送らない、既存の notification_logs 1日1通ポリシーに乗せる）。
      // #787と同様、PostgRESTの行数上限対策でfetchAllPagesを使う。
      // opened_remaining = 0（開封済み・空、使い切り済み）の item は上の期限接近
      // クエリと同じ理由（#445）で対象外とする — 空になったアイテムに「使い切って
      // ください」と通知するのは無意味なため。
      let openedAlertRows: OpenedAlertItemRow[];
      try {
        openedAlertRows = await fetchAllPages(async (from, to) => {
          const { data, error } = await supabase
            .from("items")
            .select(
              "id, name, opened_at, days_use_after_opening, item_type, deleted_at, categories(kind, days_use_after_opening)",
            )
            .eq("household_id", householdId)
            // #1413: アーカイブ・削除済みのアイテムは通知しない。
            .is("deleted_at", null)
            .not("opened_at", "is", null)
            .gt("units", 0)
            .or("opened_remaining.is.null,opened_remaining.neq.0")
            .order("id", { ascending: true })
            .range(from, to);
          if (error) throw error;
          return (data ?? []) as OpenedAlertItemRow[];
        });
      } catch (error) {
        console.error("Failed to fetch opened-alert items for user", pref.user_id, error);
        return;
      }

      // #937と同様、日用品は開封後アラート通知の対象からも除外する
      // （selectOpenedAlertItems、openedAlertSelection.test.ts でカバー）。
      let openedAlertItems = selectOpenedAlertItems(openedAlertRows);

      const warrantyRows = pref.warranty_enabled
        ? await fetchAllPages<WarrantyItemRow>(async (from, to) => {
            const { data, error } = await supabase
              .from("items")
              .select(
                "id, name, warranty_until, item_type, categories(kind), deleted_at, units, opened_remaining",
              )
              .eq("household_id", householdId)
              .is("deleted_at", null)
              .gte("warranty_until", zoned.date)
              .lte(
                "warranty_until",
                new Date(Date.parse(zoned.date) + 30 * 86400000).toISOString().slice(0, 10),
              )
              .order("id")
              .range(from, to);
            if (error) throw error;
            return (data ?? []) as WarrantyItemRow[];
          })
        : [];
      let warrantyItems = selectWarrantyItems(warrantyRows, zoned.date, pref.warranty_enabled);

      // 期限接近・開封後アラートのいずれも0件の場合のみスキップする（どちらか
      // 一方でも非0件なら送信する）。
      if (items.length === 0 && openedAlertItems.length === 0 && warrantyItems.length === 0) return;

      const { data: userSettings } = await supabase
        .from("user_settings")
        .select("language")
        .eq("user_id", pref.user_id)
        .maybeSingle();
      const language = isSupportedLanguage(userSettings?.language) ? userSettings.language : "ja";

      // 定期実行時は notification_logs を見て、当日分が既に確定済み（＝実送信に
      // 成功済み）ならスキップする（重複送信防止）。
      // #1619: 配信前の専用予約と実配信後の送信済みログは別管理。予約済みの重複実行は
      // 抑止し、すべて失敗したと判明した場合だけ次の時刻に再試行する。
      if (scheduled) {
        const { data: existingLog, error: logError } = await supabase
          .from("notification_logs")
          .select("user_id")
          .eq("user_id", pref.user_id)
          .eq("sent_on", zoned.date)
          .maybeSingle();
        if (logError || existingLog) {
          if (logError) console.error("Failed to read notification log", logError);
          return;
        }
        const itemKeys = [
          ...items.map((item) => notificationItemKey("expiry", item.id)),
          ...openedAlertItems.map((item) => notificationItemKey("opened", item.id)),
          ...warrantyItems.map((item) => notificationItemKey("warranty", item.id)),
        ];
        const { data: claimed, error: claimError } = await supabase.rpc(
          "claim_scheduled_notification_attempt",
          { ...attempt, p_item_keys: itemKeys },
        );
        if (claimError || !Array.isArray(claimed) || claimed.length === 0) {
          if (claimError) console.error("Failed to reserve scheduled expiry attempt", claimError);
          return;
        }
        const keys = new Set<string>(claimed);
        items = filterNotificationItems(items, "expiry", keys);
        openedAlertItems = filterNotificationItems(openedAlertItems, "opened", keys);
        warrantyItems = filterNotificationItems(warrantyItems, "warranty", keys);
      }

      // #967: 通知種別の間で重複するアイテムIDを件数・リンクのため一意化する。
      const uniqueItemIds = new Set([
        ...items.map((item) => item.id),
        ...openedAlertItems.map((item) => item.id),
        ...warrantyItems.map((item) => item.id),
      ]);
      const count = uniqueItemIds.size;

      // #967: 期限接近セットと開封後アラートセットを1件の通知本文にマージする。
      const content = buildMergedNotificationContent({
        language,
        expiringItems: items,
        openedAlertItems,
        warrantyItems,
      });
      if (!content) return;
      const { title, body, emailText } = content;
      const notificationUrl = buildNotificationTargetUrl({
        itemIds: [...uniqueItemIds],
        hasExpiringItems: items.length > 0,
      });

      // Send push notifications
      let pushDelivered = false;
      let deliveryUncertain = false;
      if (pref.push_enabled) {
        const vapidPublicKey = deps.env("VAPID_PUBLIC_KEY");
        const vapidPrivateKey = deps.env("VAPID_PRIVATE_KEY");
        const vapidSubject = deps.env("VAPID_SUBJECT");

        if (vapidPublicKey && vapidPrivateKey && vapidSubject) {
          // #834: lazy dynamic import — this package (via http_ece) reads
          // process.env.ECE_KEYLOG at module top level, which would require
          // --allow-env just to import this module in tests (e.g.
          // preflight/cron-auth tests that never reach this line). A static
          // top-level import would fail in real CI too, since `deno test`
          // there runs without --allow-env.
          const { default: webpush } = await import("npm:web-push@3");
          webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

          const { data: subs, error: subsError } = await supabase
            .from("push_subscriptions")
            .select("id, endpoint, p256dh, auth")
            .eq("user_id", pref.user_id);

          if (subsError) {
            // #760: don't let a transient push_subscriptions read failure
            // throw here — an uncaught error would skip the email fallback
            // below and leave the user with zero notifications for the day.
            console.error("Failed to fetch push_subscriptions:", subsError);
            await recordNotificationFailure(
              (failure) => supabase.from("notification_failures").insert(failure),
              {
                user_id: pref.user_id,
                notification_type: "expiry",
                channel: "push",
                failure_code: "push_subscriptions_unavailable",
              },
            );
          } else {
            const outcomes = await Promise.all(
              (subs as PushSubscription[]).map(async (sub) => {
                try {
                  await webpush.sendNotification(
                    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                    JSON.stringify({ title, body, data: { url: notificationUrl } }),
                  );
                  return true;
                } catch (err: unknown) {
                  const status = (err as { statusCode?: number }).statusCode;
                  if (typeof status !== "number" || status < 400) deliveryUncertain = true;
                  if (status === 410 || status === 404) {
                    // Subscription expired — remove it
                    await supabase.from("push_subscriptions").delete().eq("id", sub.id);
                  }
                  console.error("Push failed:", err);
                  return false;
                }
              }),
            );
            pushDelivered = wasAnyPushDelivered(outcomes);
            if (outcomes.length === 0 || outcomes.some((delivered) => !delivered)) {
              await recordNotificationFailure(
                (failure) => supabase.from("notification_failures").insert(failure),
                {
                  user_id: pref.user_id,
                  notification_type: "expiry",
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
              notification_type: "expiry",
              channel: "push",
              failure_code: "push_config_missing",
            },
          );
        }
      }

      // Send email notifications via Resend
      let emailDelivered = false;
      if (pref.email_enabled) {
        if (!pref.email_address) {
          await recordNotificationFailure(
            (failure) => supabase.from("notification_failures").insert(failure),
            {
              user_id: pref.user_id,
              notification_type: "expiry",
              channel: "email",
              failure_code: "email_address_missing",
            },
          );
        } else if (!resendApiKey) {
          await recordNotificationFailure(
            (failure) => supabase.from("notification_failures").insert(failure),
            {
              user_id: pref.user_id,
              notification_type: "expiry",
              channel: "email",
              failure_code: "email_config_missing",
            },
          );
        } else {
          try {
            const res = await deps.fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${resendApiKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                from: resendFrom,
                to: pref.email_address,
                subject: title,
                text: emailText,
              }),
            });
            if (res.ok) {
              emailDelivered = true;
            } else {
              console.error("Email send failed:", await res.text());
              await recordNotificationFailure(
                (failure) => supabase.from("notification_failures").insert(failure),
                {
                  user_id: pref.user_id,
                  notification_type: "expiry",
                  channel: "email",
                  failure_code: "email_delivery_failed",
                },
              );
            }
          } catch (error) {
            deliveryUncertain = true; // no definitive provider response
            console.error("Email send failed", error);
            await recordNotificationFailure(
              (failure) => supabase.from("notification_failures").insert(failure),
              {
                user_id: pref.user_id,
                notification_type: "expiry",
                channel: "email",
                failure_code: "email_delivery_failed",
              },
            );
          }
        }
      }

      // #827: 実送信の成否が判明した後、少なくとも1チャネルが実際に配信できた
      // 場合のみ当日分の送信枠を確定する。どのチャネルも配信できなかった場合は
      // 確定せず、次回実行時にリトライできるようにする。
      if (scheduled) {
        const delivered = shouldClaimNotificationSlot({
          pushEnabled: pref.push_enabled,
          pushDelivered,
          emailEnabled: pref.email_enabled,
          emailDelivered,
        });
        if (delivered) {
          const { error } = await supabase
            .from("notification_logs")
            .upsert(
              { user_id: pref.user_id, sent_on: zoned.date, item_count: count },
              { onConflict: "user_id,sent_on", ignoreDuplicates: true },
            );
          if (error) console.error("Failed to save successful notification log", error);
        }
        if (!delivered && deliveryUncertain) return;
        const { data: finished, error } = await supabase.rpc(
          "finish_scheduled_notification_attempt",
          {
            ...attempt,
            p_delivered: delivered,
            p_item_keys: [
              ...items.map((item) => notificationItemKey("expiry", item.id)),
              ...openedAlertItems.map((item) => notificationItemKey("opened", item.id)),
              ...warrantyItems.map((item) => notificationItemKey("warranty", item.id)),
            ],
          },
        );
        if (error || finished !== true)
          console.error("Failed to finish scheduled expiry attempt", error);
      }
    }),
  );

  const errors = results.filter((r) => r.status === "rejected");
  if (errors.length > 0) {
    console.error("Some notifications failed:", errors);
  }

  return new Response(
    JSON.stringify({
      processed: prefs.length,
      errors: errors.length,
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
};

if (import.meta.main) Deno.serve((req) => handler(req));
