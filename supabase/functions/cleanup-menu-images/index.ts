import { isAuthorizedCronRequest } from "./auth.ts";
import { cleanupOrphanMenuImages, type OrphanMenuImageStore } from "./cleanup.ts";

/**
 * menu-images の孤立オブジェクト掃除（docs/specs/features/agent-menu.md §4.6）。
 * pg_cron（cleanup-menu-images-daily）から X-Cron-Secret 付きで毎日呼ばれる。
 */

const BUCKET = "menu-images";

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

export const handler = async (
  req: Request,
  createStore?: () => Promise<OrphanMenuImageStore>,
): Promise<Response> => {
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);
  if (!isAuthorizedCronRequest(req, Deno.env.get("CRON_SECRET"))) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  try {
    const store = await (createStore ?? createSupabaseStore)();
    const result = await cleanupOrphanMenuImages(store);
    console.log(JSON.stringify({ event: "cleanup-menu-images", ...result }));
    return jsonResponse(result);
  } catch (error) {
    console.error("cleanup-menu-images failed", error);
    return jsonResponse({ error: "Cleanup failed" }, 500);
  }
};

const createSupabaseStore = async (): Promise<OrphanMenuImageStore> => {
  // 認証テストなどでネットワークを要求しないよう lazy import（send-waste-digest と同じ）
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  return {
    async listOrphans(limit) {
      const { data, error } = await supabase.rpc("list_orphan_menu_images", { p_limit: limit });
      if (error) throw new Error(error.message);
      return ((data ?? []) as Array<{ name: unknown }>).flatMap((row) =>
        typeof row.name === "string" ? [row.name] : [],
      );
    },
    async remove(paths) {
      const { data, error } = await supabase.storage.from(BUCKET).remove(paths);
      if (error) throw new Error(error.message);
      return ((data ?? []) as Array<{ name?: unknown }>).flatMap((object) =>
        typeof object.name === "string" ? [object.name] : [],
      );
    },
  };
};

if (import.meta.main) {
  Deno.serve((req) => handler(req));
}
