import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { type ConsumeItemUndo, undoConsumeItem } from "@/hooks/useConsumeItem";
import { LOTS_KEY } from "@/hooks/useItemLots";
import { removeMenuRecipeImageFiles } from "@/hooks/useMenuRecipeImage";
import { executeRecipe, type ExecuteRecipeResult } from "@/hooks/useRecipes";
import { QUERY_KEY as SHOPPING_QUERY_KEY, upsertShoppingItem } from "@/hooks/useShoppingList";
import type { MenuImportExistingRecipe } from "@/lib/menuImport";
import { normalizeMenuShoppingUnits } from "@/lib/menuShopping";
import { OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast-context";
import type { Item } from "@/types/item";
import {
  createEmptyMenuDay,
  MEAL_SLOTS,
  type MealSlot,
  type MenuDay,
  type MenuImportPayload,
  type MenuImportResult,
  type MenuIngredient,
  type MenuRecipe,
} from "@/types/menu";
import type { RecipeWithItems } from "@/types/recipe";
import type { UpsertShoppingItemInput } from "@/types/shopping";
import type { Json } from "@/types/supabase";

/**
 * AI エージェント献立（docs/specs/features/agent-menu.md §4.3）のデータ hook。
 * 既存の `meal_plans` / `recipes` とは別テーブル（menu_recipes / menu_recipe_ingredients）。
 */

const MENUS_KEY = ["menus"] as const;

export const menuDayQueryKey = (date: string) => [...MENUS_KEY, date] as const;

/**
 * 献立カードが在庫の足りる / 不足の判定に使う FEFO ロット（#1346）のキャッシュキー。
 * LOTS_KEY を接頭辞にして、「作った」・取り消し後の LOTS_KEY の invalidate で取り直す。
 */
export const menuFefoLotsQueryKey = (itemIds: readonly string[]) =>
  [...LOTS_KEY, "menu-recipe-fefo", itemIds] as const;

const MENU_DAY_STALE_TIME = 30_000;

const MENU_RECIPE_COLUMNS =
  "id, planned_date, meal_slot, position, name, description, servings, steps, source, cooked_at, image_path, created_at, menu_recipe_ingredients(id, recipe_id, position, name, quantity, unit, item_id, consume_amount)";

interface MenuIngredientRow {
  id: string;
  recipe_id: string;
  position: number;
  name: string;
  quantity: number | string | null;
  unit: string | null;
  item_id: string | null;
  consume_amount: number | string | null;
}

interface MenuRecipeRow {
  id: string;
  planned_date: string;
  meal_slot: string;
  position: number;
  name: string;
  description: string | null;
  servings: number | string | null;
  steps: unknown;
  source: string | null;
  cooked_at: string | null;
  image_path: string | null;
  created_at: string;
  menu_recipe_ingredients: MenuIngredientRow[] | null;
}

const isMealSlot = (value: string): value is MealSlot =>
  (MEAL_SLOTS as readonly string[]).includes(value);

// PostgREST は numeric を number で返すが、精度設定によっては文字列になるため揃える。
const toNumberOrNull = (value: number | string | null): number | null => {
  if (value === null) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
};

const toSteps = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((step): step is string => typeof step === "string") : [];

const toMenuIngredient = (row: MenuIngredientRow): MenuIngredient => ({
  id: row.id,
  recipe_id: row.recipe_id,
  position: row.position,
  name: row.name,
  quantity: toNumberOrNull(row.quantity),
  unit: row.unit,
  item_id: row.item_id,
  consume_amount: toNumberOrNull(row.consume_amount),
});

/** menu_recipes の行（食材を埋め込み済み）を枠ごとに並べた `MenuDay` にする。 */
export const toMenuDay = (rows: readonly MenuRecipeRow[]): MenuDay => {
  const day = createEmptyMenuDay();
  const sorted = [...rows].sort(
    (a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at),
  );
  for (const row of sorted) {
    if (!isMealSlot(row.meal_slot)) continue;
    const ingredients = (row.menu_recipe_ingredients ?? [])
      .map(toMenuIngredient)
      .sort((a, b) => a.position - b.position);
    day[row.meal_slot].push({
      id: row.id,
      planned_date: row.planned_date,
      meal_slot: row.meal_slot,
      position: row.position,
      name: row.name,
      description: row.description,
      servings: toNumberOrNull(row.servings),
      steps: toSteps(row.steps),
      source: row.source,
      cooked_at: row.cooked_at,
      image_path: row.image_path ?? null,
      ingredients,
    });
  }
  return day;
};

export const fetchMenuDay = async (date: string): Promise<MenuDay> => {
  const { data, error } = await supabase
    .from("menu_recipes")
    .select(MENU_RECIPE_COLUMNS)
    .eq("planned_date", date)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return toMenuDay((data ?? []) as unknown as MenuRecipeRow[]);
};

const menuDayQueryOptions = (date: string) => ({
  queryKey: menuDayQueryKey(date),
  queryFn: () => fetchMenuDay(date),
  staleTime: MENU_DAY_STALE_TIME,
});

/** その日（YYYY-MM-DD）の献立を朝・昼・夜の枠ごとに取得する。 */
export const useMenuDay = (date: string) => useQuery(menuDayQueryOptions(date));

/** 前後の日を先読みする（日付切替を速くするため）。 */
export const prefetchMenuDay = (qc: QueryClient, date: string): Promise<void> =>
  qc.prefetchQuery(menuDayQueryOptions(date));

/** 期間の献立のキャッシュキー。MENUS_KEY を接頭辞にして、献立の更新時の invalidate で取り直す */
export const menuRangeQueryKey = (from: string, to: string) =>
  [...MENUS_KEY, "range", from, to] as const;

/**
 * 期間（`from`〜`to`、両端を含む）の献立を、日付 → 朝・昼・夜 → 並び順で 1 列に並べて取得する（#1350）。
 * 1 日あたりのレシピは数件のため、7 日分でも PostgREST の行数上限には届かない。
 */
export const fetchMenuRange = async (from: string, to: string): Promise<MenuRecipe[]> => {
  const { data, error } = await supabase
    .from("menu_recipes")
    .select(MENU_RECIPE_COLUMNS)
    .gte("planned_date", from)
    .lte("planned_date", to)
    .order("planned_date", { ascending: true })
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const rowsByDate = new Map<string, MenuRecipeRow[]>();
  for (const row of (data ?? []) as unknown as MenuRecipeRow[]) {
    const rows = rowsByDate.get(row.planned_date) ?? [];
    rows.push(row);
    rowsByDate.set(row.planned_date, rows);
  }
  return [...rowsByDate.keys()].sort().flatMap((date) => {
    const day = toMenuDay(rowsByDate.get(date) ?? []);
    return MEAL_SLOTS.flatMap((slot) => day[slot]);
  });
};

/** 期間（`from`〜`to`、YYYY-MM-DD・両端を含む）の献立を取得する（#1350）。 */
export const useMenuRange = (from: string, to: string) =>
  useQuery({
    queryKey: menuRangeQueryKey(from, to),
    queryFn: () => fetchMenuRange(from, to),
    staleTime: MENU_DAY_STALE_TIME,
  });

const useMenuMutationErrorToast = () => {
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return (error: Error) => {
    if (error instanceof OfflineError) toast(t("offlineError"), "error");
    else toast(t("unknownError"), "error");
  };
};

export const deleteMenuRecipe = async (recipeId: string): Promise<void> => {
  requireOnline();
  const { data, error } = await supabase
    .from("menu_recipes")
    .delete()
    .eq("id", recipeId)
    .select("image_path");
  if (error) throw new Error(error.message);
  // 行を消した後に画像ファイルも消す（失敗しても孤立ファイルが残るだけ）
  const imagePaths = (data ?? []).flatMap((row) => (row.image_path ? [row.image_path] : []));
  await removeMenuRecipeImageFiles(imagePaths);
};

export const useDeleteMenuRecipe = () => {
  const qc = useQueryClient();
  const onError = useMenuMutationErrorToast();
  return useMutation({
    mutationFn: deleteMenuRecipe,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MENUS_KEY });
    },
    onError,
  });
};

export interface UpdateMenuIngredientInput {
  id: string;
  quantity?: number | null;
  unit?: string | null;
  item_id?: string | null;
  consume_amount?: number | null;
}

export const updateMenuIngredient = async ({
  id,
  ...fields
}: UpdateMenuIngredientInput): Promise<void> => {
  requireOnline();
  // undefined のキーは送らない（指定した項目だけ更新する）。null は「消す」。
  const patch: Omit<UpdateMenuIngredientInput, "id"> = {};
  if (fields.quantity !== undefined) patch.quantity = fields.quantity;
  if (fields.unit !== undefined) patch.unit = fields.unit;
  if (fields.item_id !== undefined) patch.item_id = fields.item_id;
  if (fields.consume_amount !== undefined) patch.consume_amount = fields.consume_amount;
  if (Object.keys(patch).length === 0) return;

  const { error } = await supabase.from("menu_recipe_ingredients").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
};

export const useUpdateMenuIngredient = () => {
  const qc = useQueryClient();
  const onError = useMenuMutationErrorToast();
  return useMutation({
    mutationFn: updateMenuIngredient,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: MENUS_KEY });
    },
    onError,
  });
};

export interface CookMenuRecipeParams {
  recipe: MenuRecipe;
  itemsById: Record<string, Item | undefined>;
  /** true の場合、在庫不足があっても、足りている食材だけ減らす */
  force?: boolean;
}

/** 在庫に紐づき、かつ消費量（consume_amount）がある食材か */
const isDeductible = (
  ingredient: MenuIngredient,
): ingredient is MenuIngredient & { item_id: string; consume_amount: number } =>
  ingredient.item_id !== null &&
  ingredient.consume_amount !== null &&
  ingredient.consume_amount > 0;

/**
 * 紐づけた在庫アイテムが一覧に無い（削除済み）食材の ID（#1334）。
 * 在庫はソフトデリートのため `item_id` は残り続ける。
 */
export const findMissingLinkedIngredientIds = (
  recipe: MenuRecipe,
  itemsById: Record<string, Item | undefined>,
): string[] =>
  recipe.ingredients
    .filter((ingredient) => ingredient.item_id !== null && !itemsById[ingredient.item_id])
    .map((ingredient) => ingredient.id);

/**
 * 献立レシピを既存 `executeRecipe` が受け取る `RecipeWithItems` に変換する。
 * 在庫に紐づき、かつ消費量（consume_amount）がある食材だけを対象にする。
 * `itemsById` を渡すと、紐づけ先の在庫が見つからない（削除済み）食材も除く（#1334）。
 */
export const toExecutableRecipe = (
  recipe: MenuRecipe,
  itemsById?: Record<string, Item | undefined>,
): RecipeWithItems => ({
  id: recipe.id,
  user_id: "",
  name: recipe.name,
  created_at: "",
  updated_at: "",
  items: recipe.ingredients.flatMap((ingredient) =>
    isDeductible(ingredient) && (itemsById === undefined || itemsById[ingredient.item_id])
      ? [
          {
            id: ingredient.id,
            recipe_id: recipe.id,
            item_id: ingredient.item_id,
            amount: ingredient.consume_amount,
            created_at: "",
          },
        ]
      : [],
  ),
});

export interface CookMenuRecipeResult extends ExecuteRecipeResult {
  /** 在庫に紐づいているが consume_amount が無いため減らさなかった食材の ID */
  unconsumedIngredientIds: string[];
  /** 紐づけた在庫が削除済みのため減らさなかった食材の ID（#1334） */
  missingItemIngredientIds: string[];
}

/** 画面を開いた後に、ほかの端末で「作った」記録が変わっていた（#1463）。在庫は減らしていない。 */
export class MenuCookConflictError extends Error {
  /** 現在の記録。取り消し・削除されていれば null */
  readonly cookedAt: string | null;
  constructor(cookedAt: string | null) {
    super("The recipe was cooked by another request");
    this.cookedAt = cookedAt;
  }
}

/**
 * `cooked_at` が `expected` のままのときだけ `next` に変える。変えられたら true。
 */
const replaceCookedAt = async (
  recipeId: string,
  expected: string | null,
  next: string | null,
): Promise<boolean> => {
  const query = supabase.from("menu_recipes").update({ cooked_at: next }).eq("id", recipeId);
  const { data, error } = await (
    expected === null ? query.is("cooked_at", null) : query.eq("cooked_at", expected)
  ).select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
};

const fetchCookedAt = async (recipeId: string): Promise<string | null> => {
  const { data, error } = await supabase
    .from("menu_recipes")
    .select("cooked_at")
    .eq("id", recipeId);
  if (error) throw new Error(error.message);
  return data?.[0]?.cooked_at ?? null;
};

/**
 * 「作った」操作。在庫の確認を通ったら先に `cooked_at` を記録し、それから紐づいた食材の消費量を
 * 既存 `executeRecipe` で在庫から減らす。記録は画面の値から変わっていないときだけ成功するため、
 * 世帯の 2 人が同じ献立で押しても在庫は一度しか減らない（変わっていれば `MenuCookConflictError`、
 * #1463）。紐づいた食材が 0 件でも executed になり、作った記録だけ付く。消費対象があったのに
 * 1 件も減らせず失敗だけだった場合は、記録を元に戻す。
 */
export const cookMenuRecipe = async ({
  recipe,
  itemsById,
  force = false,
}: CookMenuRecipeParams): Promise<CookMenuRecipeResult> => {
  requireOnline();
  const executable = toExecutableRecipe(recipe, itemsById);
  const cookedAt = new Date().toISOString();
  const result = await executeRecipe({
    recipe: executable,
    itemsById,
    force,
    beforeConsume: async () => {
      if (await replaceCookedAt(recipe.id, recipe.cooked_at, cookedAt)) return;
      throw new MenuCookConflictError(await fetchCookedAt(recipe.id));
    },
  });
  const missingItemIngredientIds = findMissingLinkedIngredientIds(recipe, itemsById);
  const missing = new Set(missingItemIngredientIds);
  const unconsumedIngredientIds = recipe.ingredients
    .filter((i) => i.item_id && !missing.has(i.id) && !isDeductible(i))
    .map((i) => i.id);
  const allFailed =
    executable.items.length > 0 &&
    result.consumedItemIds.length === 0 &&
    result.failedItemIds.length > 0;
  if (result.status === "executed" && allFailed) {
    // 戻せなくても、在庫を減らせなかったことは failedItemIds で伝わる
    await replaceCookedAt(recipe.id, cookedAt, recipe.cooked_at).catch(() => false);
  }
  return { ...result, unconsumedIngredientIds, missingItemIngredientIds };
};

/** 「作った」とその取り消しの後に、献立と（在庫を動かしたなら）在庫まわりのキャッシュを更新する */
export const invalidateAfterMenuCook = async (
  qc: QueryClient,
  consumedItemIds: readonly string[],
): Promise<void> => {
  await Promise.all([
    qc.invalidateQueries({ queryKey: MENUS_KEY }),
    // useExecuteRecipe と同じキー群（消費で在庫・ロット・消費履歴・買い物リストが変わる）
    ...(consumedItemIds.length > 0
      ? [
          qc.invalidateQueries({ queryKey: ["items"] }),
          qc.invalidateQueries({ queryKey: LOTS_KEY }),
          qc.invalidateQueries({ queryKey: ["consumption-logs-all"] }),
          ...consumedItemIds.map((itemId) =>
            qc.invalidateQueries({ queryKey: ["consumption-logs", itemId] }),
          ),
          qc.invalidateQueries({ queryKey: ["shopping"] }),
        ]
      : []),
  ]);
};

export const useCookMenuRecipe = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  const showErrorToast = useMenuMutationErrorToast();
  return useMutation({
    mutationFn: cookMenuRecipe,
    onSuccess: async (result) => {
      if (result.status !== "executed") return;
      await invalidateAfterMenuCook(qc, result.consumedItemIds);
      if (result.logInsertFailed) toast(t("consumptionLogFailed"), "warning");
    },
    onError: async (error) => {
      // 競合は画面側が確認ダイアログで伝える。表示中の古い記録だけ取り直す
      if (error instanceof MenuCookConflictError) {
        await qc.invalidateQueries({ queryKey: MENUS_KEY });
        return;
      }
      showErrorToast(error);
    },
  });
};

export interface UndoCookMenuRecipeParams {
  recipeId: string;
  /** `cookMenuRecipe` の結果の `consumeUndos`（消費した順） */
  consumeUndos: readonly ConsumeItemUndo[];
  /** 「作った」前の cooked_at（作り直しなら前回の日時、初回なら null）に戻す */
  previousCookedAt: string | null;
  /**
   * 1 件戻すたびに呼ぶ。途中で失敗して再試行するとき、戻し済みの分を `consumeUndos` から
   * 外して残りだけを戻せるようにするため（戻し済みの分は照合が合わず必ず競合になる）。
   */
  onConsumeUndone?: (undo: ConsumeItemUndo) => void;
}

/**
 * 「作った」の取り消し（#1342）。減らした在庫を後に減らしたものから順に戻し
 * （同じ在庫を複数回減らした場合も、各回の楽観的排他制御の照合が合うように逆順にする）、
 * cooked_at を「作った」前の値に戻す。途中で失敗（別の消費が入っていた等）したら throw する。
 */
export const createUndoCookMenuRecipe =
  (undoConsume: (undo: ConsumeItemUndo) => Promise<void>) =>
  async ({
    recipeId,
    consumeUndos,
    previousCookedAt,
    onConsumeUndone,
  }: UndoCookMenuRecipeParams): Promise<void> => {
    requireOnline();
    for (const undo of [...consumeUndos].reverse()) {
      await undoConsume(undo);
      onConsumeUndone?.(undo);
    }
    const { error } = await supabase
      .from("menu_recipes")
      .update({ cooked_at: previousCookedAt })
      .eq("id", recipeId);
    if (error) throw new Error(error.message);
  };

export const undoCookMenuRecipe = createUndoCookMenuRecipe(undoConsumeItem);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const toCount = (value: unknown): number => (typeof value === "number" ? value : 0);

export const importMenuPlan = async (payload: MenuImportPayload): Promise<MenuImportResult> => {
  requireOnline();
  const { data, error } = await supabase.rpc("import_menu_plan", {
    p_payload: payload as unknown as Json,
  });
  if (error) throw new Error(error.message);
  const result: unknown = data;
  if (!isRecord(result)) throw new Error("Unexpected import_menu_plan response");
  return {
    days: toCount(result.days),
    recipes: toCount(result.recipes),
    linked: toCount(result.linked),
  };
};

/** 取り込みプレビューの既存レシピのキーの 2 番目の要素（`["menus", "import-existing", dates]`） */
const MENU_IMPORT_EXISTING_SEGMENT = "import-existing";

/**
 * 取り込み成功後に献立のクエリを取り直す。取り込みプレビューの既存レシピ（`import-existing`）は除く。
 * ダイアログが閉じるまでこのクエリは有効なため、一緒に取り直すと今登録した行が「置き換え」と判定され、
 * 送信ボタンが一瞬「置き換えて登録する」に変わる（不要なリクエストも 1 回増える。#1361）。
 * プレビューは `staleTime: 0` なので、次にダイアログを開いたときに取り直される。
 */
export const invalidateAfterMenuImport = (qc: QueryClient) =>
  qc.invalidateQueries({
    queryKey: MENUS_KEY,
    predicate: (query) => query.queryKey[1] !== MENU_IMPORT_EXISTING_SEGMENT,
  });

export const useImportMenuPlan = () => {
  const qc = useQueryClient();
  const onError = useMenuMutationErrorToast();
  return useMutation({
    mutationFn: importMenuPlan,
    onSuccess: async () => {
      await invalidateAfterMenuImport(qc);
    },
    onError,
  });
};

/**
 * 取り込みで置き換わる既存レシピ（#1354）。取り込む日付（最大 31 日）のレシピの枠・作った記録・写真の有無。
 * どの枠が置き換わるかの判定は `summarizeMenuImportReplacements`（src/lib/menuImport.ts）。
 */
export const fetchMenuImportExistingRecipes = async (
  dates: readonly string[],
): Promise<MenuImportExistingRecipe[]> => {
  if (dates.length === 0) return [];
  const { data, error } = await supabase
    .from("menu_recipes")
    .select("planned_date, meal_slot, cooked_at, image_path")
    .in("planned_date", [...dates]);
  if (error) throw new Error(error.message);
  return data ?? [];
};

/** 取り込みのプレビュー中だけ、取り込む日付の既存レシピを読む（`dates` が null の間は読まない）。 */
export const useMenuImportExistingRecipes = (dates: readonly string[] | null) =>
  useQuery({
    // 取り込み後の invalidate からは外す（`invalidateAfterMenuImport`、#1361）
    queryKey: [...MENUS_KEY, MENU_IMPORT_EXISTING_SEGMENT, dates ?? []],
    queryFn: () => fetchMenuImportExistingRecipes(dates ?? []),
    enabled: dates !== null && dates.length > 0,
    // 取り込み直前の状態を見たいので、毎回取り直す
    staleTime: 0,
  });

export interface AddMenuShoppingItemsParams {
  items: readonly { name: string; linkedItemId: string | null; desiredUnits: number }[];
  /** 買い物リストの行に付けるメモ（例: 「献立: 鮭の塩焼き」） */
  note: string | null;
}

export interface AddMenuShoppingItemsResult {
  added: number;
  failed: number;
}

/**
 * 献立の不足食材を買い物リスト（未購入）へ追加する（#1336）。既存の `upsertShoppingItem` を
 * 1 件ずつ呼ぶため、同名・同じ在庫の未購入行があれば新規作成せず統合される。
 * 一部だけ失敗しても続け、件数で返す（オフラインは最初に throw）。
 */
export const createAddMenuShoppingItems =
  (upsert: (input: UpsertShoppingItemInput) => Promise<unknown>) =>
  async ({ items, note }: AddMenuShoppingItemsParams): Promise<AddMenuShoppingItemsResult> => {
    requireOnline();
    let added = 0;
    let failed = 0;
    // 同じ行への並行マージ競合を避けるため順番に処理する
    for (const item of items) {
      try {
        await upsert({
          name: item.name,
          desired_units: normalizeMenuShoppingUnits(item.desiredUnits),
          note,
          linked_item_id: item.linkedItemId,
        });
        added++;
      } catch (error) {
        if (error instanceof OfflineError) throw error;
        failed++;
      }
    }
    return { added, failed };
  };

const addMenuShoppingItems = createAddMenuShoppingItems(upsertShoppingItem);

export const useAddMenuShoppingItems = () => {
  const qc = useQueryClient();
  const onError = useMenuMutationErrorToast();
  return useMutation({
    mutationFn: addMenuShoppingItems,
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: [SHOPPING_QUERY_KEY] });
    },
    onError,
  });
};
