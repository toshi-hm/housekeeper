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
