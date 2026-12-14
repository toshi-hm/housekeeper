import type { Meta, StoryObj } from "@storybook/react";

import {
  ingredientWithItem,
  ingredientWithoutItem,
  salmonItem,
} from "@/components/organisms/menu.fixtures";

import { MenuIngredientRow } from "./MenuIngredientRow";

const meta = {
  component: MenuIngredientRow,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <ul className="max-w-md">
        <Story />
      </ul>
    ),
  ],
  args: {
    onSaveQuantity: () => {},
    onOpenLinkPicker: () => {},
  },
} satisfies Meta<typeof MenuIngredientRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { ingredient: ingredientWithItem, linkedItem: salmonItem },
};

export const Short: Story = {
  args: { ingredient: ingredientWithItem, linkedItem: { ...salmonItem, units: 1 } },
};

/** この食材だけなら足りるが、同じ在庫を使う他の食材と合わせると足りない（#1341） */
export const ShortWithOtherIngredients: Story = {
  args: { ingredient: ingredientWithItem, linkedItem: salmonItem, requiredAmount: 4 },
};

/** 集計在庫（3 切れ）は足りるが、「作った」で減らす FEFO ロットには 1 切れしかない（#1346） */
export const ShortInFefoLot: Story = {
  args: { ingredient: ingredientWithItem, linkedItem: salmonItem, availableAmount: 1 },
};

/** 「作った」で減らす FEFO ロットを取得中。足りる / 不足を確定させない（#1353） */
export const StockChecking: Story = {
  args: { ingredient: ingredientWithItem, linkedItem: salmonItem, isStockChecking: true },
};

export const NoConsumeAmount: Story = {
  args: { ingredient: { ...ingredientWithItem, consume_amount: null }, linkedItem: salmonItem },
};

export const Unlinked: Story = {
  args: { ingredient: ingredientWithoutItem },
};

/** 紐づけ先の在庫が削除済み（#1334） */
export const LinkedItemMissing: Story = {
  args: { ingredient: ingredientWithItem, isLinkedItemMissing: true },
};

export const Saving: Story = {
  args: { ingredient: ingredientWithItem, linkedItem: salmonItem, isSaving: true },
};
