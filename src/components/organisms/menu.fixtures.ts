/**
 * 献立（agent-menu）コンポーネントの Story・テスト共通のサンプルデータ。
 * 本番コードからは import しない。
 */
import type { Item } from "@/types/item";
import type { MenuDay, MenuIngredient, MenuRecipe } from "@/types/menu";

export const MENU_FIXTURE_DATE = "2026-12-08";

export const salmonItem: Item = {
  id: "item-salmon",
  user_id: "user-1",
  name: "鮭",
  units: 3,
  content_amount: 1,
  content_unit: "切れ",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
} as Item;

const riceItem: Item = {
  id: "item-rice",
  user_id: "user-1",
  name: "米",
  units: 1,
  content_amount: 100,
  content_unit: "g",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
} as Item;

export const menuFixtureItems: Item[] = [salmonItem, riceItem];

export const ingredientWithItem: MenuIngredient = {
  id: "ing-salmon",
  recipe_id: "recipe-salmon",
  position: 0,
  name: "鮭",
  quantity: 2,
  unit: "切れ",
  item_id: salmonItem.id,
  consume_amount: 2,
};

export const ingredientWithoutItem: MenuIngredient = {
  id: "ing-salt",
  recipe_id: "recipe-salmon",
  position: 1,
  name: "塩",
  quantity: null,
  unit: "少々",
  item_id: null,
  consume_amount: null,
};

export const salmonRecipe: MenuRecipe = {
  id: "recipe-salmon",
  planned_date: MENU_FIXTURE_DATE,
  meal_slot: "dinner",
  position: 0,
  name: "鮭の塩焼き",
  description: "皮はパリッと焼く",
  servings: 2,
  steps: ["鮭に塩をふって 10 分置く", "グリルで 8 分焼く"],
  source: "dots",
  cooked_at: null,
  image_path: null,
  ingredients: [ingredientWithItem, ingredientWithoutItem],
};

export const oyakodonRecipe: MenuRecipe = {
  id: "recipe-oyakodon",
  planned_date: MENU_FIXTURE_DATE,
  meal_slot: "lunch",
  position: 0,
  name: "親子丼",
  description: null,
  servings: null,
  steps: [],
  source: "Muse",
  cooked_at: "2026-12-08T03:30:00Z",
  image_path: null,
  ingredients: [],
};

export const menuFixtureDay: MenuDay = {
  breakfast: [],
  lunch: [oyakodonRecipe],
  dinner: [salmonRecipe],
};

export const emptyMenuDay: MenuDay = { breakfast: [], lunch: [], dinner: [] };
