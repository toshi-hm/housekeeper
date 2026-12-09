import type { Meta, StoryObj } from "@storybook/react";

import { menuFixtureItems, oyakodonRecipe, salmonRecipe } from "./menu.fixtures";
import { MenuRecipeCard } from "./MenuRecipeCard";

const meta = {
  component: MenuRecipeCard,
  tags: ["autodocs"],
  decorators: [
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
