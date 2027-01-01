import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";

import { clearCartCheckOffStorage } from "@/hooks/useCartCheckOff";
import { unsubscribePushOnSignOut } from "@/hooks/useNotificationPreferences";
import { AuthContext, type AuthContextValue } from "@/lib/auth-context";
import { clearAllItemFormDrafts } from "@/lib/itemFormDraft";
import { clearOfflineActionQueue } from "@/lib/offlineActionQueue";
import { clearAllPendingPurchaseImages } from "@/lib/offlinePendingPurchaseImage";
import { persister, queryClient } from "@/lib/queryClient";
import { supabase } from "@/lib/supabase";
import { SUPABASE_REST_CACHE_NAME } from "@/lib/swCacheNames";

// #828: リフレッシュトークンの失効時、supabase-jsは自動的にセッションを破棄して
// "SIGNED_OUT" イベントを発火する（ユーザー自身のサインアウトと同じイベント）。
// これらのパス自体はセッションが無いことを許容している（/login はコード入力
// ステップの表示に、/forgot-password と /reset-password はパスワード再設定に必要なため）ので、
// 遷移中の無限ループや意図しないリダイレクトを避ける。
const PUBLIC_PATHS = ["/login", "/forgot-password", "/reset-password", "/oauth/consent"];

const isPublicPath = (pathname: string): boolean =>
  PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));

/**
 * session を Context 経由でアプリ全体に提供し、`onAuthStateChange` で
 * セッション切れ（リフレッシュ失敗によるサインアウトを含む）を能動的に検知して
 * `/login` へ誘導する（#828, docs/specs/features/auth.md）。
 *
 * 各ルートの `beforeLoad` による初回アクセス時のガードとは独立して、既に
 * マウント済みの画面上でセッションが失効した場合もカバーする。
 */
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const router = useRouter();
  const [session, setSession] = useState<AuthContextValue["session"]>(null);

  useEffect(() => {
    // supabase-jsはsubscribe直後に現在のsessionを"INITIAL_SESSION"イベントとして
    // 発火するため、getSession()を別途呼ぶと非同期処理が競合し、TOKEN_REFRESHED等が
    // 間に挟まった場合に古いsessionで上書きしてしまう。このリスナーのみに一本化する。
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);

      if (event === "SIGNED_OUT") {
        // 前ユーザーの在庫・個人情報がTanStack Queryのキャッシュ、および
        // IndexedDBへ永続化された分（24h保持、src/lib/queryClient.ts）に
        // 残ったまま次のログインユーザーへ表示されるのを防ぐ。
        queryClient.clear();
        void persister.removeClient();
        // #1053: 買い物オフラインキュー・カートチェック状態・アイテム下書きは
        // user_idを含まない固定キーのlocalStorageに永続化されているため、上記の
        // TanStack Query/IndexedDBのクリアだけでは前ユーザーの分が残る。同一
        // ブラウザで別アカウントへログインし直した際に、前ユーザーの情報が次の
        // ユーザーへ引き継がれたり、処理できないオフラインキューが先頭で
        // 詰まったりするのを防ぐため、ここでまとめて消す。
        clearOfflineActionQueue();
        clearCartCheckOffStorage();
        clearAllItemFormDrafts();
        // #1085: 買い物中モードのオフライン購入キューに添付された画像は、上記の
        // clearOfflineActionQueue() が消すlocalStorage側のキューとは別に、IndexedDB
        // （src/lib/offlinePendingPurchaseImage.ts）へactionId単位で保存されている。
        // キュー自体が失われるとこのactionIdを二度と参照できず孤立するため、ここで
        // まとめて消す。
        void clearAllPendingPurchaseImages();
        // #1086: 通知ONのままサインアウトすると、前ユーザーのPush購読
        // （push_subscriptionsテーブル）が残り、ログアウト後もこの端末へ期限アラート等
        // の個人情報を含む通知が届き続けてしまう。設定画面での明示的なOFF
        // （NotificationSettings.tsx）と同じ解除処理を、失敗してもログアウト自体は
        // ブロックしないベストエフォートで呼ぶ。
        void unsubscribePushOnSignOut();
        // #1057: Service Worker（src/sw.ts）のNetworkFirstキャッシュはURLのみを
        // キーにしており、ユーザーごとに分離されていない。共有端末で別アカウントへ
        // ログインし直した直後にオフライン/タイムアウトが起きると、前ユーザーの
        // Supabase REST応答（在庫・買い物リスト等）がキャッシュフォールバックとして
        // 次のユーザーに返ってしまう恐れがあるため、ログアウト時に消す。Cache Storage
        // APIが無い環境（テスト環境等）では何もしない。
        if (typeof caches !== "undefined") {
          void caches.delete(SUPABASE_REST_CACHE_NAME);
        }

        if (!isPublicPath(router.state.location.pathname)) {
          void router.navigate({ to: "/login" });
        }
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [router]);

  return <AuthContext.Provider value={{ session }}>{children}</AuthContext.Provider>;
};
