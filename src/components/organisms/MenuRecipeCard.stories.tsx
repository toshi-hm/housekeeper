import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { menuFefoLotsQueryKey } from "@/hooks/useMenus";
import { sumConsumeAmountByItemId } from "@/lib/menuStock";
import type { MenuRecipe } from "@/types/menu";

import { menuFixtureItems, oyakodonRecipe, salmonRecipe } from "./menu.fixtures";
import { MenuRecipeCard } from "./MenuRecipeCard";

/**
 * 展開時に取りに行く FEFO ロット（#1346）を「ロット無し」（= 集計在庫で判定）として先に入れておく。
 * Storybook は Supabase に接続しないため、入れないと取得中（「確認中」、#1353）→ 失敗の
 * タイミング次第で見た目が変わる。
 */
const SeedNoFefoLots = ({ recipe, children }: { recipe?: MenuRecipe; children: ReactNode }) => {
  const qc = useQueryClient();
  useState(() => {
    if (!recipe) return null;
    const itemIds = [...sumConsumeAmountByItemId(recipe.ingredients).keys()].sort();
    qc.setQueryData(menuFefoLotsQueryKey(itemIds), {});
    return null;
  });
  return children;
};

const withNoFefoLots: Decorator = (Story, context) => (
  <SeedNoFefoLots recipe={(context.args as { recipe?: MenuRecipe }).recipe}>
    <Story />
  </SeedNoFefoLots>
);

const meta = {
  component: MenuRecipeCard,
  tags: ["autodocs"],
  decorators: [
    withNoFefoLots,
    (Story) => (
      <div className="w-[360px]">
        <Story />
      </div>
    ),
  ],
  args: { items: menuFixtureItems },
} satisfies Meta<typeof MenuRecipeCard>;

export default meta;
type Story = StoryObj<typeof meta>;

// 更新系（作った・削除・量の変更）は Supabase に接続しないため実行するとエラー toast になる。
// 表示状態の確認が目的。
export const Default: Story = {
  args: { recipe: salmonRecipe },
};

export const Expanded: Story = {
  args: { recipe: salmonRecipe, defaultExpanded: true },
};

export const Cooked: Story = {
  args: { recipe: oyakodonRecipe, defaultExpanded: true },
};

// 写真は signed URL を取りに行くため、Storybook では取得に失敗してアイコン表示 +「写真を読み込めませんでした」になる。
// 失敗が確定するタイミング（再試行あり）で見た目が変わるため VRT からは外す。
export const WithImage: Story = {
  args: {
    recipe: {
      ...salmonRecipe,
      image_path: "household-id/recipe-salmon/0b6f5a5e-1111-4222-8333-944455556666.webp",
    },
    defaultExpanded: true,
  },
  parameters: { vrt: { disable: true } },
};

export const ShortStock: Story = {
  args: {
    recipe: salmonRecipe,
    items: menuFixtureItems.map((item) => ({ ...item, units: 1 })),
    defaultExpanded: true,
  },
};

export const MultipleShoppingPacks: Story = {
  args: {
    recipe: salmonRecipe,
    items: menuFixtureItems.map((item) => ({ ...item, units: 0 })),
    defaultExpanded: true,
  },
};

// 「作った」記録のあるレシピは、在庫が不足していても「不足分を買い物リストへ」を出さない（#1359）
export const CookedShortStock: Story = {
  args: {
    recipe: { ...salmonRecipe, cooked_at: "2026-12-08T03:30:00Z" },
    items: menuFixtureItems.map((item) => ({ ...item, units: 1 })),
    defaultExpanded: true,
  },
};
