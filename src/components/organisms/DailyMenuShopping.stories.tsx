import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { LOTS_KEY } from "@/hooks/useItemLots";
import { QUERY_KEY as SHOPPING_QUERY_KEY } from "@/hooks/useShoppingList";
import type { MenuRecipe } from "@/types/menu";

import { DailyMenuShopping } from "./DailyMenuShopping";
import {
  ingredientWithItem,
  MENU_FIXTURE_DATE,
  menuFixtureItems,
  oyakodonRecipe,
  salmonRecipe,
} from "./menu.fixtures";

/** Supabase に接続しないため、買い物リスト（未購入）と FEFO ロットをキャッシュに入れておく */
const withShoppingCache: Decorator = (Story) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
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

// 朝・夜で同じ鮭を使う（在庫 3 切れに対して 2 + 2 切れ必要で、日単位では不足）
const salmonBreakfast: MenuRecipe = {
  ...salmonRecipe,
  id: "recipe-salmon-breakfast",
  meal_slot: "breakfast",
  name: "鮭おにぎり",
  ingredients: [{ ...ingredientWithItem, id: "ing-salmon-breakfast" }],
};

const meta = {
  component: DailyMenuShopping,
  tags: ["autodocs"],
  decorators: [withShoppingCache],
  args: {
    date: MENU_FIXTURE_DATE,
    recipes: [salmonBreakfast, oyakodonRecipe, salmonRecipe],
    items: menuFixtureItems,
    itemsLoaded: true,
  },
} satisfies Meta<typeof DailyMenuShopping>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 候補があるときだけボタンを出す。押すと 1 日分の候補をまとめたシートが開く */
export const Default: Story = {};

export const MultiplePacks: Story = {
  args: { items: menuFixtureItems.map((item) => ({ ...item, units: 0 })) },
};

/** 作った記録のあるレシピだけの日は候補が無く、何も表示しない */
export const NoCandidates: Story = {
  args: { recipes: [oyakodonRecipe] },
};
