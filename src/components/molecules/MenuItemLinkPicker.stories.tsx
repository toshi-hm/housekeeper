import type { Meta, StoryObj } from "@storybook/react";

import {
  ingredientWithItem,
  ingredientWithoutItem,
  menuFixtureItems,
} from "@/components/organisms/menu.fixtures";

import { MenuItemLinkPicker } from "./MenuItemLinkPicker";

const meta = {
  component: MenuItemLinkPicker,
  tags: ["autodocs"],
  args: {
    open: true,
    items: menuFixtureItems,
    onLink: () => {},
    onUnlink: () => {},
    onClose: () => {},
  },
} satisfies Meta<typeof MenuItemLinkPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { ingredient: { ...ingredientWithoutItem, name: "米" } },
};

export const Linked: Story = {
  args: { ingredient: ingredientWithItem },
};

export const NoResults: Story = {
  args: { ingredient: ingredientWithoutItem },
};

export const Saving: Story = {
  args: { ingredient: ingredientWithItem, isSaving: true },
};
