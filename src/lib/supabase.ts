import { createClient } from "@supabase/supabase-js";

import { createFreshReadFetch } from "@/lib/freshReadFetch";
import { queryClient } from "@/lib/queryClient";
import type { Database } from "@/types/supabase";

export type { Database } from "@/types/supabase";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

if (!supabaseUrl || !supabasePublishableKey) {
  throw new Error(
    "Missing required environment variables: VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY must be set.",
  );
}

export const supabase = createClient<Database>(supabaseUrl, supabasePublishableKey, {
  global: { fetch: createFreshReadFetch({ isUpdating: () => queryClient.isMutating() > 0 }) },
  auth: {
    // 再設定メールのリンク（type=recovery）で通常のセッションを作らせない（#1438）。
    // params は検索パラメーターが優先され、一覧画面の ?type=all に上書きされるためフラグメントを見る。
    detectSessionInUrl: (url, params) =>
      new URLSearchParams(url.hash.slice(1)).get("type") !== "recovery" &&
      Boolean(params.access_token || params.error_description),
  },
});

/**
 * パスワード再設定専用のクライアント（#1438）。セッションをメモリにだけ持ち、
 * 通常の `supabase` と共有しないため、再設定中に他の画面へ入れない。
 */
export const createPasswordRecoveryClient = () =>
  createClient<Database>(supabaseUrl, supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: "housekeeper-password-recovery",
    },
  });
