import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast-context";
import type { NotificationPreferences, UpdatePrefs } from "@/types/user";

const PREFS_KEY = ["notification-preferences"] as const;
const DEVICE_PUSH_KEY = ["device-push-subscription"] as const;

const fetchPreferences = async (): Promise<NotificationPreferences | null> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("notification_preferences")
    .select("*")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (error) throw error;
  return data as NotificationPreferences | null;
};

const upsertPreferences = async (update: UpdatePrefs): Promise<NotificationPreferences> => {
  requireOnline();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("notification_preferences")
    .upsert({ ...update, user_id: userData.user.id, updated_at: new Date().toISOString() })
    .select()
    .single();
  if (error) throw error;
  return data as NotificationPreferences;
};

const urlBase64ToUint8Array = (base64String: string): Uint8Array => {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
};

export const subscribePush = async (): Promise<void> => {
  requireOnline();
  const registration = await navigator.serviceWorker.ready;
  const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string;
  if (!vapidKey) throw new Error("VITE_VAPID_PUBLIC_KEY is not set");

  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidKey).buffer as ArrayBuffer,
  });

  const json = subscription.toJSON();
  const { error } = await supabase.functions.invoke("subscribe-push", {
    body: {
      endpoint: json.endpoint,
      keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
    },
  });
  if (error) throw error;
};

export const unsubscribePush = async (
  options: { tolerateServerError?: boolean } = {},
): Promise<void> => {
  requireOnline();
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;

  const { error } = await supabase.functions.invoke("subscribe-push", {
    body: { action: "unsubscribe", endpoint: subscription.endpoint },
  });
  // #1134: サインアウト時はセッション失効でEdge Functionが401になり得る。その場合も
  // ブラウザ側の購読は必ず解除し、以降の通知がこの端末に届かないようにする。
  if (error && !options.tolerateServerError) throw error;
  await subscription.unsubscribe();
};

/**
 * #1086: サインアウト時のベストエフォート購読解除。通知設定画面でユーザーが明示的に
 * OFFにする場合の `unsubscribePush` と異なり、失敗（オフライン・Service Worker未登録・
 * 購読なし等）を呼び出し元へ伝播させない。前ユーザーが通知ONのままサインアウトすると
 * `push_subscriptions` の行が残り、ログアウト後もその端末へ期限アラート等の個人情報を
 * 含む通知が届き続けてしまうため、`AuthProvider.tsx` の `SIGNED_OUT` ハンドラから、他の
 * ログアウト時クリーンアップ（`clearOfflineActionQueue()` 等）と同じ非致命フォールバック
 * 方針で呼ぶ。オフライン時はサーバー側の行を削除できないが、その場合は次回のログイン時
 * 等に改めて試みる他なく、ログアウト自体をブロックすべきではない。
 */
export const unsubscribePushOnSignOut = async (): Promise<void> => {
  try {
    await unsubscribePush({ tolerateServerError: true });
  } catch {
    // 非致命: 上記の通りログアウト処理は継続させる
  }
};

/** この端末（ブラウザ）がプッシュ通知に登録済みか。`push_enabled` はユーザー単位の設定で、端末ごとの登録とは別（#1461）。 */
const fetchDevicePushSubscribed = async (): Promise<boolean> => {
  const registration = await navigator.serviceWorker.ready;
  return (await registration.pushManager.getSubscription()) !== null;
};

export const useDevicePushSubscribed = (enabled: boolean) =>
  useQuery({
    queryKey: DEVICE_PUSH_KEY,
    queryFn: fetchDevicePushSubscribed,
    enabled,
    staleTime: 0,
    // 端末の中だけを見るので、オフラインでも確かめられる
    networkMode: "always",
  });

const sendTestNotification = async (): Promise<void> => {
  requireOnline();
  const { error } = await supabase.functions.invoke("send-test-notification", {
    body: {},
  });
  if (error) throw error;
};

export const useNotificationPreferences = () =>
  useQuery({
    queryKey: PREFS_KEY,
    queryFn: fetchPreferences,
    staleTime: 5 * 60_000,
  });

export const useUpdateNotificationPreferences = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: upsertPreferences,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: PREFS_KEY });
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

export const useTestNotification = () => {
  const { toast } = useToast();
  const { t } = useTranslation(["common", "notifications"]);
  return useMutation({
    mutationFn: sendTestNotification,
    onSuccess: () => {
      toast(t("notifications:testNotificationSuccess"), "success");
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("common:offlineError"), "error");
      else toast(t("notifications:testNotificationError"), "error");
    },
  });
};
