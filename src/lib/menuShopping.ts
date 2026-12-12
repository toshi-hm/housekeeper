import { sumConsumeAmountByItemId } from "@/lib/menuStock";
import { findDuplicatePlannedItem } from "@/lib/shoppingDuplicates";
import type { Item } from "@/types/item";
import type { MenuRecipe } from "@/types/menu";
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
}

type StockItem = Pick<Item, "id" | "name" | "units" | "content_amount" | "opened_remaining">;

const normalizeName = (name: string) => name.trim().toLowerCase();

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
): MenuShoppingCandidate[] => {
  const requiredByItemId = sumConsumeAmountByItemId(recipe.ingredients);
  const candidates: MenuShoppingCandidate[] = [];
  const seenNames = new Set<string>();

  for (const ingredient of recipe.ingredients) {
    let candidate: Omit<MenuShoppingCandidate, "alreadyPlanned"> | null = null;
    if (ingredient.item_id === null) {
      candidate = {
        key: ingredient.id,
        name: ingredient.name,
        linkedItemId: null,
        reason: "unlinked",
      };
    } else {
      const item = itemsById[ingredient.item_id];
      if (!item) {
        candidate = {
          key: ingredient.id,
          name: ingredient.name,
          linkedItemId: null,
          reason: "missing",
        };
      } else {
        const required = requiredByItemId.get(item.id);
        const available = getConsumableAmount(item, fefoLotByItemId[item.id]);
        if (required !== undefined && available < required) {
          candidate = {
            key: ingredient.id,
            name: item.name,
            linkedItemId: item.id,
            reason: "short",
          };
        }
      }
    }
    if (!candidate) continue;
    const nameKey = normalizeName(candidate.name);
    if (nameKey === "" || seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);
    candidates.push({
      ...candidate,
      alreadyPlanned:
        findDuplicatePlannedItem(plannedRows, {
          name: candidate.name,
          linked_item_id: candidate.linkedItemId,
        }) !== undefined,
    });
  }
  return candidates;
};

/** 既定で選択しておく候補か（不足・削除済みで、まだ買い物リストに無いもの） */
export const isDefaultSelectedCandidate = (candidate: MenuShoppingCandidate): boolean =>
  !candidate.alreadyPlanned && candidate.reason !== "unlinked";
