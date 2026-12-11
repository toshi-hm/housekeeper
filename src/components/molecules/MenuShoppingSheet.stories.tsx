import type { Meta, StoryObj } from "@storybook/react";

import type { MenuShoppingCandidate } from "@/lib/menuShopping";

import { MenuShoppingSheet } from "./MenuShoppingSheet";

const candidates: MenuShoppingCandidate[] = [
  { key: "egg", name: "卵", linkedItemId: "item-egg", reason: "short", alreadyPlanned: false },
  {
    key: "chicken",
    name: "鶏もも肉",
    linkedItemId: null,
    reason: "missing",
    alreadyPlanned: false,
  },
  { key: "mitsuba", name: "三つ葉", linkedItemId: null, reason: "unlinked", alreadyPlanned: false },
  {
    key: "onion",
    name: "玉ねぎ",
    linkedItemId: "item-onion",
    reason: "short",
    alreadyPlanned: true,
  },
];

const meta = {
  component: MenuShoppingSheet,
  tags: ["autodocs"],
  args: {
    open: true,
    recipeName: "親子丼",
    candidates,
    onSubmit: () => {},
    onClose: () => {},
  },
} satisfies Meta<typeof MenuShoppingSheet>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 不足・在庫削除済みは選択済み、未紐づけは未選択、追加済みは選べない */
export const Default: Story = {};

export const Saving: Story = {
  args: { isSaving: true },
};

/** すべて買い物リストに追加済み */
export const AllPlanned: Story = {
  args: {
    candidates: candidates.map((candidate) => ({ ...candidate, alreadyPlanned: true })),
  },
};
