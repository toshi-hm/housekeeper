import { MEAL_SLOTS, type MealSlot, type MenuImportPayload } from "@/types/menu";

/**
 * 献立の取り込み（agent-menu.md §2.4 / §3.1）で置き換わる既存レシピの集計（#1354）。
 * 取り込みは「書いた枠だけ置き換える」ため、書いた枠に既存のレシピがあれば
 * 作った記録・写真ごと削除される。プレビューでそれを示すための純粋関数。
 */

/** 置き換えの判定に使う既存レシピの列 */
export interface MenuImportExistingRecipe {
  planned_date: string;
  meal_slot: string;
  cooked_at: string | null;
  image_path: string | null;
}

interface MenuSlotReplacement {
  /** 削除される既存レシピの件数 */
  recipes: number;
  /** そのうち作った記録があるもの */
  cooked: number;
  /** そのうち写真があるもの */
  withImage: number;
}

export interface MenuImportReplacements {
  /** `menuImportSlotKey(date, slot)` ごとの集計（既存レシピが無い枠は入れない） */
  bySlot: Partial<Record<string, MenuSlotReplacement>>;
  total: MenuSlotReplacement;
}

export const menuImportSlotKey = (date: string, slot: MealSlot): string => `${date}:${slot}`;

/** 取り込む日付（重複なし・昇順） */
export const menuImportDates = (payload: Pick<MenuImportPayload, "days">): string[] =>
  [...new Set(payload.days.map((day) => day.date))].sort();

const emptyReplacement = (): MenuSlotReplacement => ({ recipes: 0, cooked: 0, withImage: 0 });

/** 取り込みで削除される既存レシピを、書いた枠ごとに数える。書いていない枠のレシピは数えない。 */
export const summarizeMenuImportReplacements = (
  payload: Pick<MenuImportPayload, "days">,
  existing: readonly MenuImportExistingRecipe[],
): MenuImportReplacements => {
  const writtenSlots = new Set<string>();
  for (const day of payload.days) {
    for (const slot of MEAL_SLOTS) {
      if (day.meals[slot] !== undefined) writtenSlots.add(menuImportSlotKey(day.date, slot));
    }
  }

  const bySlot: Partial<Record<string, MenuSlotReplacement>> = {};
  const total = emptyReplacement();
  for (const recipe of existing) {
    const key = `${recipe.planned_date}:${recipe.meal_slot}`;
    if (!writtenSlots.has(key)) continue;
    const slot = bySlot[key] ?? emptyReplacement();
    bySlot[key] = slot;
    for (const target of [slot, total]) {
      target.recipes++;
      if (recipe.cooked_at !== null) target.cooked++;
      if (recipe.image_path !== null) target.withImage++;
    }
  }
  return { bySlot, total };
};
