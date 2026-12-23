import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

import { dropExpiryForDailyGoods, type ItemType, resolveItemType } from "../_shared/itemType.ts";
import { fetchAllPages } from "../_shared/pagination.ts";
import type { AgentContext } from "./auth.ts";
import type { MealSlot, MenuImportPayload } from "./validation.ts";

/**
 * menu-api のデータアクセス。service role クライアントを使うため RLS は効かない。
 * **すべてのクエリに household_id 条件を付ける**（docs/specs/features/agent-menu.md §4.2）。
 * handler からはこのインターフェース越しに呼び、テストでは差し替える。
 */

export interface InventoryItem {
  id: string;
  name: string;
  /** 残量（items.content_unit 単位） */
  quantity: number;
  unit: string;
  expiry_date: string | null;
  /** カテゴリの既定まで含めた実際の種別。日用品の expiry_date は常に null */
  item_type: ItemType;
}

export interface MenuIngredientOut {
  id: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  item_id: string | null;
  consume_amount: number | null;
}

export interface MenuRecipeOut {
  id: string;
  name: string;
  description: string | null;
  servings: number | null;
  ingredients: MenuIngredientOut[];
  steps: string[];
  source: string | null;
  cooked_at: string | null;
  /** 画像が登録されているか（画像そのものは返さない） */
  has_image: boolean;
}

export interface MenuRecipeRecord extends MenuRecipeOut {
  planned_date: string;
  meal_slot: MealSlot;
  position: number;
}

export interface ImportResult {
  days: number;
  recipes: number;
  linked: number;
}

/** PUT /menus のあとに返す、登録された枠のレシピ（画像登録に使う id を渡すため） */
export interface MenuRecipeSummary {
  id: string;
  date: string;
  slot: MealSlot;
  position: number;
  name: string;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/** RPC が返した検証エラー（22023 / check 制約違反 23514 / 数値あふれ 22003）。400 にする。 */
export class MenuImportRejectedError extends Error {}

export interface MenuApiDb {
  resolveToken(tokenHash: string): Promise<AgentContext | null>;
  checkRateLimit(tokenId: string): Promise<RateLimitResult>;
  listInventory(householdId: string): Promise<InventoryItem[]>;
  listMenus(householdId: string, from: string, to: string): Promise<MenuRecipeRecord[]>;
  importMenuPlan(
    householdId: string,
    userId: string,
    payload: MenuImportPayload,
    defaultSource: string,
  ): Promise<ImportResult>;
  deleteMenus(householdId: string, date: string, slot: MealSlot | null): Promise<number>;
  listRecipeSummaries(householdId: string, dates: readonly string[]): Promise<MenuRecipeSummary[]>;
  /** レシピが無ければ null。あれば現在の image_path */
  getRecipeImagePath(
    householdId: string,
    recipeId: string,
  ): Promise<{ imagePath: string | null } | null>;
  /** menu-images バケットへ上書きなしでアップロードする */
  uploadRecipeImage(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** image_path が expected のままなら next に更新する。更新したら true */
  updateRecipeImagePath(
    householdId: string,
    recipeId: string,
    expected: string | null,
    next: string | null,
  ): Promise<boolean>;
  /** オブジェクトを消す。失敗しても throw しない（孤立ファイルは日次の掃除で回収される） */
  removeRecipeImages(paths: readonly string[]): Promise<void>;
}

const MENU_IMAGE_BUCKET = "menu-images";

const toNumberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
};

/** src/types/item.ts の getLotRemainingAmount と同じ計算 */
const remainingAmount = (
  units: number,
  contentAmount: number,
  openedRemaining: number | null,
): number =>
  openedRemaining !== null
    ? Math.max(0, units - 1) * contentAmount + openedRemaining
    : units * contentAmount;

interface ItemRow {
  id: string;
  name: string;
  units: number;
  content_amount: number;
  content_unit: string;
  opened_remaining: number | null;
  expiry_date: string | null;
  item_type: ItemType | null;
  categories: { kind: ItemType | null } | null;
}

interface IngredientRow {
  id: string;
  position: number;
  name: string;
  quantity: unknown;
  unit: string | null;
  item_id: string | null;
  consume_amount: unknown;
}

interface RecipeRow {
  id: string;
  planned_date: string;
  meal_slot: MealSlot;
  position: number;
  name: string;
  description: string | null;
  servings: unknown;
  steps: unknown;
  source: string | null;
  cooked_at: string | null;
  image_path?: string | null;
  menu_recipe_ingredients: IngredientRow[] | null;
}

const RECIPE_COLUMNS =
  "id, planned_date, meal_slot, position, name, description, servings, steps, source, cooked_at, image_path, menu_recipe_ingredients(id, position, name, quantity, unit, item_id, consume_amount)";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const toMenuRecipeRecord = (row: RecipeRow): MenuRecipeRecord => ({
  id: row.id,
  planned_date: row.planned_date,
  meal_slot: row.meal_slot,
  position: row.position,
  name: row.name,
  description: row.description,
  servings: toNumberOrNull(row.servings),
  ingredients: [...(row.menu_recipe_ingredients ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((ing) => ({
      id: ing.id,
      name: ing.name,
      quantity: toNumberOrNull(ing.quantity),
      unit: ing.unit,
      item_id: ing.item_id,
      consume_amount: toNumberOrNull(ing.consume_amount),
    })),
  steps: Array.isArray(row.steps)
    ? row.steps.filter((s): s is string => typeof s === "string")
    : [],
  source: row.source,
  cooked_at: row.cooked_at,
  has_image: typeof row.image_path === "string" && row.image_path.length > 0,
});

export const createSupabaseMenuApiDb = (supabase: SupabaseClient): MenuApiDb => ({
  async resolveToken(tokenHash) {
    const { data, error } = await supabase.rpc("agent_api_resolve_token", {
      p_token_hash: tokenHash,
    });
    if (error) throw new Error(`resolve token failed: ${error.message}`);
    const row: unknown = Array.isArray(data) ? data[0] : null;
    if (!isRecord(row)) return null;
    const { token_id, user_id, household_id, name } = row;
    if (
      typeof token_id !== "string" ||
      typeof user_id !== "string" ||
      typeof household_id !== "string" ||
      typeof name !== "string"
    ) {
      return null;
    }
    return { tokenId: token_id, userId: user_id, householdId: household_id, name };
  },

  async checkRateLimit(tokenId) {
    const { data, error } = await supabase.rpc("agent_api_check_rate_limit", {
      p_token_id: tokenId,
    });
    const row: unknown = Array.isArray(data) ? data[0] : null;
    if (error || !isRecord(row)) {
      // Fail closed（他のレート制限と同じ）
      console.error("[menu-api] rate limit check failed", error);
      return { allowed: false, retryAfterSeconds: 60 };
    }
    return {
      allowed: row.allowed === true,
      retryAfterSeconds: typeof row.retry_after_seconds === "number" ? row.retry_after_seconds : 60,
    };
  },

  async listInventory(householdId) {
    const rows = await fetchAllPages<ItemRow>(async (from, to) => {
      const { data, error } = await supabase
        .from("items")
        .select(
          "id, name, units, content_amount, content_unit, opened_remaining, expiry_date, item_type, categories(kind)",
        )
        .eq("household_id", householdId)
        .is("deleted_at", null)
        .order("name", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to);
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as ItemRow[];
    });
    return dropExpiryForDailyGoods(rows).map((row) => ({
      id: row.id,
      name: row.name,
      quantity: remainingAmount(
        Number(row.units),
        Number(row.content_amount),
        toNumberOrNull(row.opened_remaining),
      ),
      unit: row.content_unit,
      expiry_date: row.expiry_date,
      item_type: resolveItemType(row.item_type, row.categories?.kind),
    }));
  },

  async listMenus(householdId, from, to) {
    const rows = await fetchAllPages<RecipeRow>(async (rangeFrom, rangeTo) => {
      const { data, error } = await supabase
        .from("menu_recipes")
        .select(RECIPE_COLUMNS)
        .eq("household_id", householdId)
        .gte("planned_date", from)
        .lte("planned_date", to)
        .order("planned_date", { ascending: true })
        .order("position", { ascending: true })
        .order("id", { ascending: true })
        .range(rangeFrom, rangeTo);
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as RecipeRow[];
    });
    return rows.map(toMenuRecipeRecord);
  },

  async importMenuPlan(householdId, userId, payload, defaultSource) {
    const { data, error } = await supabase.rpc("agent_api_import_menu_plan", {
      p_household: householdId,
      p_user: userId,
      p_payload: payload,
      p_default_source: defaultSource,
    });
    if (error) {
      // 22023 は import_menu_plan 自身の検証メッセージ（パス付き）なのでそのまま返す。
      // check 制約違反・数値あふれは制約名などを出さない汎用メッセージにする。
      if (error.code === "22023") throw new MenuImportRejectedError(error.message);
      if (error.code === "23514" || error.code === "22003") {
        throw new MenuImportRejectedError("a value is out of range or violates a constraint");
      }
      throw new Error(error.message);
    }
    const result: unknown = data;
    if (!isRecord(result)) throw new Error("unexpected import result");
    return {
      days: Number(result.days ?? 0),
      recipes: Number(result.recipes ?? 0),
      linked: Number(result.linked ?? 0),
    };
  },

  async deleteMenus(householdId, date, slot) {
    let query = supabase
      .from("menu_recipes")
      .delete()
      .eq("household_id", householdId)
      .eq("planned_date", date);
    if (slot) query = query.eq("meal_slot", slot);
    const { data, error } = await query.select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length;
  },

  async listRecipeSummaries(householdId, dates) {
    if (dates.length === 0) return [];
    const { data, error } = await supabase
      .from("menu_recipes")
      .select("id, planned_date, meal_slot, position, name")
      .eq("household_id", householdId)
      .in("planned_date", [...dates])
      .order("planned_date", { ascending: true })
      .order("position", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw new Error(error.message);
    return (
      (data ?? []) as Array<
        Pick<RecipeRow, "id" | "planned_date" | "meal_slot" | "position" | "name">
      >
    ).map((row) => ({
      id: row.id,
      date: row.planned_date,
      slot: row.meal_slot,
      position: row.position,
      name: row.name,
    }));
  },

  async getRecipeImagePath(householdId, recipeId) {
    const { data, error } = await supabase
      .from("menu_recipes")
      .select("image_path")
      .eq("household_id", householdId)
      .eq("id", recipeId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!isRecord(data)) return null;
    return { imagePath: typeof data.image_path === "string" ? data.image_path : null };
  },

  async uploadRecipeImage(path, bytes, contentType) {
    const { error } = await supabase.storage
      .from(MENU_IMAGE_BUCKET)
      .upload(path, bytes, { contentType, upsert: false });
    if (error) throw new Error(`upload failed: ${error.message}`);
  },

  async updateRecipeImagePath(householdId, recipeId, expected, next) {
    let query = supabase
      .from("menu_recipes")
      .update({ image_path: next })
      .eq("household_id", householdId)
      .eq("id", recipeId);
    query = expected === null ? query.is("image_path", null) : query.eq("image_path", expected);
    const { data, error } = await query.select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  },

  async removeRecipeImages(paths) {
    if (paths.length === 0) return;
    const { error } = await supabase.storage.from(MENU_IMAGE_BUCKET).remove([...paths]);
    if (error) console.error("[menu-api] failed to remove menu images", error);
  },
});
