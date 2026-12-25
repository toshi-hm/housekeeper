import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { consumeItem, type ConsumeItemUndo } from "@/hooks/useConsumeItem";
import { LOTS_KEY } from "@/hooks/useItemLots";
import { OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabasePagination";
import { useToast } from "@/lib/toast-context";
import { isLotDepleted, type Item } from "@/types/item";
import {
  checkRecipeStock,
  type RecipeFefoLot,
  type RecipeItem,
  type RecipeItemInput,
  type RecipeShortage,
  type RecipeWithItems,
} from "@/types/recipe";

/**
 * レシピの構成アイテムそれぞれについて、`consumeItem` が実際に消費対象とする
 * FEFO ロット（賞味期限が最も近いロット。`consumeItem` と同じ並び順）を1件ずつ
 * 取得する。`checkRecipeStock` の事前チェックを実消費と同じ基準（単一ロット）に
 * 揃えるために使う。
 */
export const fetchFefoLotByItemId = async (
  itemIds: string[],
): Promise<Record<string, RecipeFefoLot | undefined>> => {
  if (itemIds.length === 0) return {};

  const { data, error } = await supabase
    .from("item_lots")
    .select("item_id, units, opened_remaining, effective_expiry_date, created_at")
    .in("item_id", itemIds)
    .order("effective_expiry_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const result: Record<string, RecipeFefoLot | undefined> = {};
  for (const lot of data ?? []) {
    // Rows arrive pre-sorted in FEFO order; keep only the first (soonest
    // expiring) non-depleted lot seen per item. consumeItem skips depleted
    // lots the same way, so the pre-check matches what will actually be used.
    if (result[lot.item_id as string]) continue;
    if (isLotDepleted(lot.units as number, lot.opened_remaining as number | null)) continue;
    result[lot.item_id as string] = {
      units: lot.units as number,
      opened_remaining: lot.opened_remaining as number | null,
    };
  }
  return result;
};

const RECIPES_KEY = ["recipes"] as const;

export const fetchRecipes = async (): Promise<RecipeWithItems[]> => {
  // #1315: 無制限 select は PostgREST の行数上限（1000）で静かに打ち切られるため、
  // 安定した並び（id タイブレーカー付き）でページングして全件取得する。
  const recipes = await fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("recipes")
      .select("*")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

  const items = await fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("recipe_items")
      .select("*")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

  const itemsByRecipe = new Map<string, RecipeItem[]>();
  for (const item of items as RecipeItem[]) {
    const list = itemsByRecipe.get(item.recipe_id) ?? [];
    list.push(item);
    itemsByRecipe.set(item.recipe_id, list);
  }

  return recipes.map((recipe) => ({
    ...recipe,
    items: itemsByRecipe.get(recipe.id) ?? [],
  })) as RecipeWithItems[];
};

export const useRecipes = () =>
  useQuery({
    queryKey: RECIPES_KEY,
    queryFn: fetchRecipes,
    staleTime: 30_000,
  });

interface SaveRecipeInput {
  id?: string;
  name: string;
  items: RecipeItemInput[];
}

export const saveRecipe = async ({ id, name, items }: SaveRecipeInput): Promise<void> => {
  requireOnline();

  // レシピ本体の更新と構成アイテムの入れ替え（削除→挿入）を1つのDB関数呼び出しに
  // まとめ、単一トランザクションとして実行する。途中で失敗しても全体がロールバック
  // され、材料が全損することはない（#1126、useShoppingTemplates の saveTemplate
  // と同じ方針）。
  const payloadItems = items
    .filter((item) => item.item_id && item.amount > 0)
    .map((item) => ({ item_id: item.item_id, amount: item.amount }));

  const { error } = await supabase.rpc("save_recipe", {
    p_id: id ?? null,
    p_name: name,
    p_items: payloadItems,
  });
  if (error) throw new Error(error.message);
};

export const useSaveRecipe = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: saveRecipe,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: RECIPES_KEY });
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

export const useDeleteRecipe = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: async (id: string) => {
      requireOnline();
      const { error } = await supabase.from("recipes").delete().eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSuccess: async () => {
      // meal_plans.recipe_id は on delete set null のため、献立側も再取得する (#1215)
      await Promise.all([
        qc.invalidateQueries({ queryKey: RECIPES_KEY }),
        qc.invalidateQueries({ queryKey: ["meal-plans"] }),
      ]);
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

export interface ExecuteRecipeResult {
  /** "blocked" = 在庫不足があり、force なしで呼ばれたため何も消費していない。
   *  呼び出し側は shortages を見せて確認を取ってから force:true で再実行する。 */
  status: "blocked" | "executed";
  consumedItemIds: string[];
  /** force:true で実行したが在庫不足のため消費をスキップしたアイテム */
  skippedItemIds: string[];
  /** 在庫は足りていたが消費処理自体が失敗した(排他制御の競合など)アイテム */
  failedItemIds: string[];
  shortages: RecipeShortage[];
  /** いずれかのアイテムで消費は成功したが consumption_logs の insert に失敗した */
  logInsertFailed: boolean;
  /** 消費した順の取り消し情報（`undoConsumeItem` で逆順に戻す。献立の「作った」取り消し #1342） */
  consumeUndos: ConsumeItemUndo[];
}

interface ExecuteRecipeParams {
  recipe: RecipeWithItems;
  /** id をキーにした対象アイテムのマップ（在庫確認・消費両方に使う） */
  itemsById: Record<string, Item | undefined>;
  /** true の場合、在庫不足があっても足りているアイテムだけ消費を実行する */
  force?: boolean;
  /** 在庫確認を通り、消費を始める直前に呼ぶ。throw すると何も消費しない（#1463） */
  beforeConsume?: () => Promise<void>;
}

/**
 * レシピの構成アイテムを一括消費する。
 *
 * 1. まず全構成アイテムの在庫を確認する (checkRecipeStock)。
 * 2. 不足があり force が指定されていなければ、何も消費せず status: "blocked" を返す。
 *    呼び出し側はこれを見て警告ダイアログを表示し、ユーザーが確認したら
 *    force: true で再実行する。
 * 3. force が指定されている場合、在庫が足りるアイテムだけ順に消費する
 *    (existing consumeItem — FEFOロット選択 + 楽観的排他制御を再利用)。
 *    在庫が足りないアイテムはスキップし、消費自体が失敗したアイテムは
 *    failedItemIds に集める（他アイテムの消費は続行するベストエフォート方式）。
 */
export const executeRecipe = async ({
  recipe,
  itemsById,
  force = false,
  beforeConsume,
}: ExecuteRecipeParams): Promise<ExecuteRecipeResult> => {
  const fefoLotByItemId = await fetchFefoLotByItemId(recipe.items.map((ri) => ri.item_id));
  const stockCheck = checkRecipeStock(recipe.items, itemsById, fefoLotByItemId);

  if (!stockCheck.ok && !force) {
    return {
      status: "blocked",
      consumedItemIds: [],
      skippedItemIds: [],
      failedItemIds: [],
      shortages: stockCheck.shortages,
      logInsertFailed: false,
      consumeUndos: [],
    };
  }

  await beforeConsume?.();

  const shortItemIds = new Set(stockCheck.shortages.map((s) => s.item_id));
  const consumedItemIds: string[] = [];
  const skippedItemIds: string[] = [];
  const failedItemIds: string[] = [];
  let logInsertFailed = false;
  const consumeUndos: ConsumeItemUndo[] = [];

  // consumeItem の戻り値（消費後の最新item）で都度更新していく作業用コピー。
  // #896: 同一 item_id がレシピ内に複数回登場する場合、2行目以降は呼び出し開始時
  // の itemsById スナップショットではなく、1行目の消費結果を踏まえた最新状態を
  // 起点に計算しないと、no-lots フォールバック（consumeItem内の直接 items.update
  // 経路）で1行目分の減算が2行目の更新に上書きされてしまう。ロットベース経路は
  // consumeLotFn が毎回 item_lots を再取得するため元々この問題は起きないが、
  // consumeItem は両経路とも最終的に最新の items 行を再取得して返すため、ここで
  // 一律に更新しても害はない。
  const currentItemsById: Record<string, Item | undefined> = { ...itemsById };

  // 1件ずつ順番に処理する（同一アイテムが複数回登場するケースでもロット競合を
  // 起こさず、テストからも呼び出し順を検証しやすいため並列化しない）。
  for (const recipeItem of recipe.items) {
    if (shortItemIds.has(recipeItem.item_id)) {
      skippedItemIds.push(recipeItem.item_id);
      continue;
    }
    const item = currentItemsById[recipeItem.item_id];
    if (!item) {
      skippedItemIds.push(recipeItem.item_id);
      continue;
    }
    try {
      requireOnline();
      const result = await consumeItem({ item, deltaAmount: recipeItem.amount });
      currentItemsById[recipeItem.item_id] = result;
      consumedItemIds.push(recipeItem.item_id);
      consumeUndos.push(result._undo);
      if (result._logInsertFailed) logInsertFailed = true;
    } catch {
      failedItemIds.push(recipeItem.item_id);
    }
  }

  return {
    status: "executed",
    consumedItemIds,
    skippedItemIds,
    failedItemIds,
    shortages: stockCheck.shortages,
    logInsertFailed,
    consumeUndos,
  };
};

export const useExecuteRecipe = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: executeRecipe,
    onSuccess: async (result) => {
      if (result.consumedItemIds.length === 0) return;
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["items"] }),
        qc.invalidateQueries({ queryKey: LOTS_KEY }),
        qc.invalidateQueries({ queryKey: ["consumption-logs-all"] }),
        // アイテム詳細の消費履歴タブ（["consumption-logs", itemId]）は
        // useConsumeItem/useConsumeLot等と同様に個別invalidateが必要 (#805)。
        ...result.consumedItemIds.map((itemId) =>
          qc.invalidateQueries({ queryKey: ["consumption-logs", itemId] }),
        ),
        // 消費で auto_reorder がトリガーされ shopping_list_items に自動追加される
        // ことがあるため、買い物リストのキャッシュも更新する (#353, #662)。
        qc.invalidateQueries({ queryKey: ["shopping"] }),
      ]);
      if (result.logInsertFailed) toast(t("consumptionLogFailed"), "warning");
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};
