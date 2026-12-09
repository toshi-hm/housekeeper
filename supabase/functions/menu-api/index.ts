import { isJsonObject } from "../_shared/json.ts";
import { authenticate } from "./auth.ts";
import {
  createSupabaseMenuApiDb,
  type MenuApiDb,
  MenuImportRejectedError,
  type MenuRecipeOut,
  type MenuRecipeRecord,
  type MenuRecipeSummary,
} from "./db.ts";
import { readImageInput } from "./image.ts";
import { deleteRecipeImage, replaceRecipeImage } from "./recipe-image.ts";
import {
  isUuid,
  MEAL_SLOTS,
  type MealSlot,
  type MenuImportPayload,
  parseDateRange,
  parseDeleteTarget,
  parseMenuImportPayload,
  type ValidationIssue,
} from "./validation.ts";

/**
 * AI エージェント向けの献立 API（docs/specs/features/agent-menu.md §3.2）。
 *
 * - 認証: `Authorization: Bearer hkp_<token>`（アプリの設定画面で発行する個人用トークン）。
 *   verify_jwt = false（supabase/config.toml）で、関数内でトークンを検証する。
 * - データアクセスは service role。RLS が効かないため、db.ts の全クエリに household_id 条件を付ける。
 * - レート制限: 1 トークンあたり 60 リクエスト/分（agent_api_check_rate_limit）。
 * - レシピ画像: `PUT|DELETE /recipes/{id}/image`（§4.6。本文は画像そのもの or JSON の base64）。
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
};

// 31 日 × 3 枠 × 複数レシピでも十分な上限。巨大な本文で関数を詰まらせない。
export const MAX_BODY_BYTES = 1_000_000;

const jsonResponse = (body: unknown, status = 200, extraHeaders: HeadersInit = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", ...extraHeaders },
  });

const badRequest = (error: string, issues: ValidationIssue[] = []): Response =>
  jsonResponse({ error, issues }, 400);

type RouteName = "inventory" | "menus" | "recipeImage";

export type Route =
  | { name: "inventory" }
  | { name: "menus" }
  | { name: "recipeImage"; recipeId: string };

const ALLOWED_METHODS: Record<RouteName, readonly string[]> = {
  inventory: ["GET"],
  menus: ["GET", "PUT", "DELETE"],
  recipeImage: ["PUT", "DELETE"],
};

/**
 * `/functions/v1/menu-api/menus` や `/menu-api/menus` からルートを取り出す。
 * `/recipes/{uuid}/image` はレシピ画像。uuid でなければ null（404）。
 */
export const resolveRoute = (pathname: string): Route | null => {
  const parts = pathname.split("/").filter(Boolean);
  const base = parts.lastIndexOf("menu-api");
  const rest = base >= 0 ? parts.slice(base + 1) : parts;
  if (rest.length === 1) {
    const [route] = rest;
    if (route === "inventory") return { name: "inventory" };
    if (route === "menus") return { name: "menus" };
    return null;
  }
  if (rest.length === 3 && rest[0] === "recipes" && rest[2] === "image") {
    const recipeId = rest[1] ?? "";
    return isUuid(recipeId) ? { name: "recipeImage", recipeId: recipeId.toLowerCase() } : null;
  }
  return null;
};

interface MenuDayOut {
  date: string;
  meals: Record<MealSlot, MenuRecipeOut[]>;
}

/** レシピの一覧を §3.1 の days 形式（日付順、枠ごと）にまとめる。 */
export const groupMenusByDay = (records: readonly MenuRecipeRecord[]): MenuDayOut[] => {
  const byDate = new Map<string, MenuDayOut>();
  for (const record of records) {
    let day = byDate.get(record.planned_date);
    if (!day) {
      day = { date: record.planned_date, meals: { breakfast: [], lunch: [], dinner: [] } };
      byDate.set(record.planned_date, day);
    }
    if (!(MEAL_SLOTS as readonly string[]).includes(record.meal_slot)) continue;
    const { planned_date: _date, meal_slot: _slot, position: _position, ...recipe } = record;
    day.meals[record.meal_slot].push(recipe);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
};

const readJsonBody = async (
  req: Request,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> => {
  const declared = Number(req.headers.get("Content-Length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return { ok: false, response: jsonResponse({ error: "Payload too large" }, 413) };
  }
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return { ok: false, response: jsonResponse({ error: "Payload too large" }, 413) };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, response: badRequest("Invalid JSON body") };
  }
};

export const createHandler =
  (getDb: () => MenuApiDb) =>
  async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      const db = getDb();
      const agent = await authenticate(req.headers.get("Authorization"), (hash) =>
        db.resolveToken(hash),
      );
      if (!agent) return jsonResponse({ error: "Unauthorized" }, 401);

      const rateLimit = await db.checkRateLimit(agent.tokenId);
      if (!rateLimit.allowed) {
        return jsonResponse({ error: "rate_limited" }, 429, {
          "Retry-After": String(rateLimit.retryAfterSeconds),
        });
      }

      const url = new URL(req.url);
      const route = resolveRoute(url.pathname);
      if (!route) return jsonResponse({ error: "Not found" }, 404);
      if (!ALLOWED_METHODS[route.name].includes(req.method)) {
        return jsonResponse({ error: "Method not allowed" }, 405, {
          Allow: ALLOWED_METHODS[route.name].join(", "),
        });
      }

      if (route.name === "recipeImage") {
        return await handleRecipeImage(req, db, agent.householdId, route.recipeId);
      }

      if (route.name === "inventory") {
        const items = await db.listInventory(agent.householdId);
        return jsonResponse({ items });
      }

      if (req.method === "GET") {
        const range = parseDateRange(url.searchParams);
        if (!range.ok) return badRequest("Invalid query", range.issues);
        const records = await db.listMenus(agent.householdId, range.value.from, range.value.to);
        return jsonResponse({ days: groupMenusByDay(records) });
      }

      if (req.method === "DELETE") {
        const target = parseDeleteTarget(url.searchParams);
        if (!target.ok) return badRequest("Invalid query", target.issues);
        const deleted = await db.deleteMenus(
          agent.householdId,
          target.value.date,
          target.value.slot,
        );
        return jsonResponse({ deleted });
      }

      // PUT /menus
      const body = await readJsonBody(req);
      if (!body.ok) return body.response;
      if (!isJsonObject(body.value)) {
        return badRequest("Invalid payload", [{ path: "", message: "body must be an object" }]);
      }
      const payload = parseMenuImportPayload(body.value);
      if (!payload.ok) return badRequest("Invalid payload", payload.issues);

      try {
        const result = await db.importMenuPlan(
          agent.householdId,
          agent.userId,
          payload.value,
          agent.name,
        );
        const recipes = await listWrittenRecipes(db, agent.householdId, payload.value);
        return jsonResponse({
          imported: { days: result.days, recipes: result.recipes },
          linked: result.linked,
          ...(recipes ? { recipes } : {}),
        });
      } catch (error) {
        if (error instanceof MenuImportRejectedError) {
          return badRequest("Invalid payload", [{ path: "", message: error.message }]);
        }
        throw error;
      }
    } catch (error) {
      console.error("[menu-api] unexpected error", error);
      return jsonResponse({ error: "Internal server error" }, 500);
    }
  };

/**
 * 画像を続けて登録できるよう、書き込んだ枠のレシピを日付 → 枠（朝昼夜）→ 位置の順で返す。
 * 取り込みはコミット済みなので、この取得に失敗しても 500 にはせず recipes を省く
 * （500 を見たエージェントが再送すると、レシピが作り直されて id が変わるため）。
 */
const listWrittenRecipes = async (
  db: MenuApiDb,
  householdId: string,
  payload: MenuImportPayload,
): Promise<MenuRecipeSummary[] | null> => {
  const written = new Set(
    payload.days.flatMap((day) =>
      MEAL_SLOTS.filter((slot) => day.meals[slot] !== undefined).map(
        (slot) => `${day.date}:${slot}`,
      ),
    ),
  );
  try {
    const summaries = await db.listRecipeSummaries(
      householdId,
      payload.days.map((day) => day.date),
    );
    return summaries
      .filter((recipe) => written.has(`${recipe.date}:${recipe.slot}`))
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          MEAL_SLOTS.indexOf(a.slot) - MEAL_SLOTS.indexOf(b.slot) ||
          a.position - b.position,
      );
  } catch (error) {
    console.error("[menu-api] failed to list imported recipes", error);
    return null;
  }
};

const handleRecipeImage = async (
  req: Request,
  db: MenuApiDb,
  householdId: string,
  recipeId: string,
): Promise<Response> => {
  if (req.method === "DELETE") {
    const result = await deleteRecipeImage(db, householdId, recipeId);
    if (result.status === "not_found") return jsonResponse({ error: "Recipe not found" }, 404);
    if (result.status === "conflict") return jsonResponse({ error: "conflict" }, 409);
    return jsonResponse({ deleted: result.deleted });
  }

  const input = await readImageInput(req);
  if (!input.ok) return jsonResponse({ error: input.error }, input.status);
  const result = await replaceRecipeImage(db, householdId, recipeId, input.bytes, input.image);
  if (result.status === "not_found") return jsonResponse({ error: "Recipe not found" }, 404);
  if (result.status === "conflict") return jsonResponse({ error: "conflict" }, 409);
  return jsonResponse({
    recipe_id: recipeId,
    content_type: input.image.contentType,
    size: input.bytes.byteLength,
  });
};

let cachedDb: MenuApiDb | null = null;

/** service role クライアントは初回リクエスト時に作る（テストで env / ネットワークを要求しない）。 */
const getServiceRoleDb = (createClient: (url: string, key: string) => unknown): MenuApiDb => {
  if (cachedDb) return cachedDb;
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) throw new Error("Supabase service role is not configured");
  cachedDb = createSupabaseMenuApiDb(
    createClient(supabaseUrl, serviceRoleKey) as Parameters<typeof createSupabaseMenuApiDb>[0],
  );
  return cachedDb;
};

if (import.meta.main) {
  const { createClient } = await import("jsr:@supabase/supabase-js@2");
  const handler = createHandler(() =>
    getServiceRoleDb((url, key) =>
      createClient(url, key, {
        auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
      }),
    ),
  );
  Deno.serve(handler);
}
