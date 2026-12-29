import { unsubscribePushOnSignOut } from "@/hooks/useNotificationPreferences";
import { supabase } from "@/lib/supabase";

/**
 * #1134: ユーザー操作によるサインアウト。`SIGNED_OUT` 発火時点ではセッションが
 * 破棄済みで subscribe-push が401になるため、Push購読の解除はセッションが有効な
 * signOut() の「前」に行う。
 */
export const signOutUser = async (
  unsubscribePush: () => Promise<void> = unsubscribePushOnSignOut,
): Promise<void> => {
  await unsubscribePush();
  // 既定の global はほかの端末もログアウトさせ、未同期の操作まで消す。通信できないときは
  // 何も起きない。local はこの端末のセッションを、通信より先に消す（#1551）。
  await supabase.auth.signOut({ scope: "local" });
};
