import type { MenuIngredient } from "@/types/menu";

/**
 * 献立レシピ内で、在庫アイテムごとに「作った」ときに減らす量を合算する（#1341）。
 * `checkRecipeStock`（src/types/recipe.ts）と同じく、同じ `item_id` を使う食材の
 * `consume_amount` を足し合わせる。紐づけなし・減らす量が未設定（または 0 以下）の食材は数えない。
 */
export const sumConsumeAmountByItemId = (
  ingredients: readonly Pick<MenuIngredient, "item_id" | "consume_amount">[],
): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const ingredient of ingredients) {
    if (ingredient.item_id === null) continue;
    if (ingredient.consume_amount === null || ingredient.consume_amount <= 0) continue;
    totals.set(
      ingredient.item_id,
      (totals.get(ingredient.item_id) ?? 0) + ingredient.consume_amount,
    );
  }
  return totals;
};
