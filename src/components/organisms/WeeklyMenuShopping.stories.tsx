import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { LOTS_KEY } from "@/hooks/useItemLots";
import { menuRangeQueryKey } from "@/hooks/useMenus";
import { QUERY_KEY as SHOPPING_QUERY_KEY } from "@/hooks/useShoppingList";
import { addDaysToKey } from "@/lib/menuFormat";
import type { MenuRecipe } from "@/types/menu";

import {
  ingredientWithItem,
  menuFixtureItems,
  oyakodonRecipe,
  salmonRecipe,
} from "./menu.fixtures";
import { WEEKLY_MENU_SHOPPING_DAYS, WeeklyMenuShopping } from "./WeeklyMenuShopping";

const START = "2026-12-15";
const END = addDaysToKey(START, WEEKLY_MENU_SHOPPING_DAYS - 1);

// 鮭は在庫 3 切れ。12/15 と 12/18 にそれぞれ 2 切れ使うので、各日では足りるが 7 日分では不足
const weekRecipes: MenuRecipe[] = [
  { ...salmonRecipe, id: "recipe-salmon-day1", planned_date: START },
  oyakodonRecipe,
  {
    ...salmonRecipe,
    id: "recipe-salmon-day4",
    planned_date: "2026-12-18",
    name: "鮭おにぎり",
    ingredients: [{ ...ingredientWithItem, id: "ing-salmon-day4" }],
  },
];

/** Supabase に接続しないため、期間の献立・買い物リスト（未購入）・FEFO ロットをキャッシュに入れておく */
const withMenuCache =
  (recipes: MenuRecipe[]): Decorator =>
  (Story) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    queryClient.setQueryData(menuRangeQueryKey(START, END), recipes);
    queryClient.setQueryData([SHOPPING_QUERY_KEY, "planned"], []);
    queryClient.setQueryData([...LOTS_KEY, "menu-recipe-fefo", ["item-salmon"]], {});
    return (
      <QueryClientProvider client={queryClient}>
        <div className="w-[360px]">
          <Story />
        </div>
      </QueryClientProvider>
    );
  };

const meta = {
  component: WeeklyMenuShopping,
  tags: ["autodocs"],
  args: {
    startDate: START,
    items: menuFixtureItems,
    itemsLoaded: true,
  },
} satisfies Meta<typeof WeeklyMenuShopping>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 7 日分で合算して不足があるときだけボタンを出す。押すと日付付きのレシピ名で候補をまとめたシートが開く */
export const Default: Story = {
  decorators: [withMenuCache(weekRecipes)],
};

/** 期間のレシピがすべて作った記録ありなら、候補が無く何も表示しない */
export const NoCandidates: Story = {
  decorators: [withMenuCache([oyakodonRecipe])],
};
