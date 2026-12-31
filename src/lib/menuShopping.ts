import { sumConsumeAmountByItemId } from "@/lib/menuStock";
import { findDuplicatePlannedItem } from "@/lib/shoppingDuplicates";
import { type Item, roundFloat } from "@/types/item";
import type { MenuIngredient, MenuRecipe } from "@/types/menu";
import { getConsumableAmount, type RecipeFefoLot } from "@/types/recipe";
import type { ShoppingItem } from "@/types/shopping";

/**
 * 献立の食材を買い物リストへ追加する候補（#1336、agent-menu.md §2.2）。
 * - `short`: 在庫に紐づいていて、減らす量の合計に在庫が足りない
 * - `missing`: 紐づけた在庫が削除済み
 * - `unlinked`: 在庫に紐づいていない（調味料など手持ちのものも多いため、既定では選ばない）
 */
export type MenuShoppingReason = "short" | "missing" | "unlinked";

export interface MenuShoppingCandidate {
  /** 候補の識別子（代表する食材の ID） */
  key: string;
  /** 買い物リストに入れる名前（在庫に紐づく不足は在庫アイテム名、それ以外は食材名） */
  name: string;
  /** 不足のときだけ在庫アイテム ID（購入時に在庫へ統合できるように） */
  linkedItemId: string | null;
  reason: MenuShoppingReason;
  /** すでに買い物リスト（未購入）にある */
  alreadyPlanned: boolean;
  /** 買い足すパック数（1 以上の整数） */
  desiredUnits: number;
  /** その食材を使うレシピ名（1 日分をまとめて追加するときだけ。#1347） */
  recipeNames?: string[];
}

interface StockItem extends Pick<Item, "id" | "name" | "units" | "opened_remaining"> {
  content_amount?: number | null;
}

const normalizeName = (name: string) => name.trim().toLowerCase();

/** shopping_list_items.desired_units は PostgreSQL の integer 列。 */
export const MAX_MENU_SHOPPING_UNITS = 2_147_483_647;

export const normalizeMenuShoppingUnits = (value: number): number =>
  Number.isFinite(value) ? Math.min(MAX_MENU_SHOPPING_UNITS, Math.max(1, Math.ceil(value))) : 1;

/** 不足量（在庫の content_unit）を買う個数に換算する。内容量が分からなければ1個。 */
export const toShortageUnits = (
  required: number,
  available: number,
  contentAmount: number | null | undefined,
): number =>
  typeof contentAmount === "number" && Number.isFinite(contentAmount) && contentAmount > 0
    ? normalizeMenuShoppingUnits(roundFloat(roundFloat(required - available) / contentAmount))
    : 1;

/** 同じ名前の候補をまとめるときに残す理由の優先度（大きいほど優先） */
const REASON_PRIORITY = {
  short: 2,
  missing: 1,
  unlinked: 0,
} as const satisfies Record<MenuShoppingReason, number>;

const isAlreadyPlanned = (
  plannedRows: readonly ShoppingItem[],
  candidate: Pick<MenuShoppingCandidate, "name" | "linkedItemId">,
): boolean =>
  findDuplicatePlannedItem(plannedRows, {
    name: candidate.name,
    linked_item_id: candidate.linkedItemId,
  }) !== undefined;

interface IngredientEntry {
  ingredient: MenuIngredient;
  recipeName: string;
}

/**
 * 食材（どのレシピの食材か付き）から候補を作る共通処理。
 * 減らす量は渡した食材すべてで在庫アイテムごとに合算して不足を判定する（#1341 / #1347）。
 * `withRecipeNames` のときは、候補ごとに使うレシピ名（重複なし・出現順）を付ける。
 */
const buildCandidatesFromEntries = (
  entries: readonly IngredientEntry[],
  itemsById: Record<string, StockItem | undefined>,
  plannedRows: readonly ShoppingItem[],
  fefoLotByItemId: Record<string, RecipeFefoLot | undefined>,
  withRecipeNames: boolean,
): MenuShoppingCandidate[] => {
  const requiredByItemId = sumConsumeAmountByItemId(entries.map((entry) => entry.ingredient));
  const candidates: MenuShoppingCandidate[] = [];
  const candidateByName = new Map<string, MenuShoppingCandidate>();

  for (const { ingredient, recipeName } of entries) {
    let candidate: Omit<MenuShoppingCandidate, "alreadyPlanned"> | null = null;
    if (ingredient.item_id === null) {
      candidate = {
        key: ingredient.id,
        name: ingredient.name,
        linkedItemId: null,
        reason: "unlinked",
        desiredUnits: 1,
      };
    } else {
      const item = itemsById[ingredient.item_id];
      if (!item) {
        candidate = {
          key: ingredient.id,
          name: ingredient.name,
          linkedItemId: null,
          reason: "missing",
          desiredUnits: 1,
        };
      } else {
        const required = requiredByItemId.get(item.id);
        const stock = getConsumableAmount(
          { ...item, content_amount: item.content_amount ?? 0 },
          fefoLotByItemId[item.id],
        );
        const available = Number.isFinite(stock) ? stock : 0;
        if (required !== undefined && available < required) {
          candidate = {
            key: ingredient.id,
            name: item.name,
            linkedItemId: item.id,
            reason: "short",
            // consume_amount と available はどちらも在庫の content_unit。食材の表示単位では計算しない。
            desiredUnits: toShortageUnits(required, available, item.content_amount),
          };
        }
      }
    }
    if (!candidate) continue;
    const nameKey = normalizeName(candidate.name);
    if (nameKey === "") continue;
    const existing = candidateByName.get(nameKey);
    if (existing) {
      if (existing.recipeNames && !existing.recipeNames.includes(recipeName)) {
        existing.recipeNames.push(recipeName);
      }
      // 同名の候補は、より優先度の高い理由（不足 > 削除済み > 未紐づけ）のもので置き換える。
      // 未紐づけのままだと既定で選ばれず（#1347）、削除済みのままだと在庫との紐づけが失われ、
      // 購入しても在庫に統合されないため（#1368）
      if (REASON_PRIORITY[candidate.reason] > REASON_PRIORITY[existing.reason]) {
        Object.assign(existing, candidate, {
          alreadyPlanned: isAlreadyPlanned(plannedRows, candidate),
        });
      }
      continue;
    }
    const built: MenuShoppingCandidate = {
      ...candidate,
      alreadyPlanned: isAlreadyPlanned(plannedRows, candidate),
      ...(withRecipeNames ? { recipeNames: [recipeName] } : {}),
    };
    candidateByName.set(nameKey, built);
    candidates.push(built);
  }
  return candidates;
};

/**
 * 献立レシピから、買い物リストへ追加する候補を作る。同じ在庫アイテム・同じ名前の候補は 1 件にまとめる。
 * 在庫が足りる・減らす量が未設定の紐づけ済み食材は候補にしない。
 * 足りる / 不足は「作った」と同じく、`fefoLotByItemId` があれば FEFO ロット 1 件の残量で判定する（#1346）。
 */
export const buildMenuShoppingCandidates = (
  recipe: Pick<MenuRecipe, "ingredients">,
  itemsById: Record<string, StockItem | undefined>,
  plannedRows: readonly ShoppingItem[],
  fefoLotByItemId: Record<string, RecipeFefoLot | undefined> = {},
): MenuShoppingCandidate[] =>
  buildCandidatesFromEntries(
    recipe.ingredients.map((ingredient) => ({ ingredient, recipeName: "" })),
    itemsById,
    plannedRows,
    fefoLotByItemId,
    false,
  );

/**
 * 1 日分の献立から、買い物リストへ追加する候補をまとめて作る（#1347）。
 * - 「作った」記録のあるレシピは除く（在庫はもう減らしてあり、買い足す必要がない）
 * - 同じ在庫アイテムを複数のレシピで使う場合は、減らす量を日単位で合算して不足を判定する
 * - 候補ごとに、その食材を使うレシピ名（`recipeNames`）を付ける
 *
 * 合算した量は、FEFO ロット 1 件ではなく集計在庫（全ロットの合計）と比べる（#1358）。
 * 「作った」はレシピごとに FEFO ロットを取り直すため、複数レシピなら 1 件目のロットを
 * 使い切った後は次のロットから減らせる。ロット 1 件と比べると、在庫が足りるのに「不足」と出てしまう。
 */
export const buildDailyMenuShoppingCandidates = (
  recipes: readonly Pick<MenuRecipe, "name" | "ingredients" | "cooked_at">[],
  itemsById: Record<string, StockItem | undefined>,
  plannedRows: readonly ShoppingItem[],
): MenuShoppingCandidate[] =>
  buildCandidatesFromEntries(
    recipes
      .filter((recipe) => recipe.cooked_at === null)
      .flatMap((recipe) =>
        recipe.ingredients.map((ingredient) => ({ ingredient, recipeName: recipe.name })),
      ),
    itemsById,
    plannedRows,
    {},
    true,
  );

/** 既定で選択しておく候補か（不足・削除済みで、まだ買い物リストに無いもの） */
export const isDefaultSelectedCandidate = (candidate: MenuShoppingCandidate): boolean =>
  !candidate.alreadyPlanned && candidate.reason !== "unlinked";

/**
 * 期間（複数日）の献立から、買い物リストへ追加する候補をまとめて作る（#1350）。
 * 判定は 1 日分（`buildDailyMenuShoppingCandidates`）と同じで、日をまたいで同じ在庫を使う場合も合算し、集計在庫と比べる。
 * 候補のレシピ名には日付を付ける（例: `12/9 (水) 鮭の塩焼き`）。
 */
export const buildPeriodMenuShoppingCandidates = (
  recipes: readonly Pick<MenuRecipe, "name" | "ingredients" | "cooked_at" | "planned_date">[],
  itemsById: Record<string, StockItem | undefined>,
  plannedRows: readonly ShoppingItem[],
  formatDate: (dateKey: string) => string,
): MenuShoppingCandidate[] =>
  buildDailyMenuShoppingCandidates(
    recipes.map((recipe) => ({
      ...recipe,
      name: `${formatDate(recipe.planned_date)} ${recipe.name}`,
    })),
    itemsById,
    plannedRows,
  );
