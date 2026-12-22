import type { Meta, StoryObj } from "@storybook/react";

import type { MenuShoppingCandidate } from "@/lib/menuShopping";

import { MenuShoppingSheet } from "./MenuShoppingSheet";

const candidates: MenuShoppingCandidate[] = [
  {
    key: "egg",
    name: "卵",
    linkedItemId: "item-egg",
    reason: "short",
    desiredUnits: 1,
    alreadyPlanned: false,
  },
  {
    key: "chicken",
    name: "鶏もも肉",
    linkedItemId: null,
    reason: "missing",
    desiredUnits: 1,
    alreadyPlanned: false,
  },
  {
    key: "mitsuba",
    name: "三つ葉",
    linkedItemId: null,
    reason: "unlinked",
    desiredUnits: 1,
    alreadyPlanned: false,
  },
  {
    key: "onion",
    name: "玉ねぎ",
    linkedItemId: "item-onion",
    reason: "short",
    desiredUnits: 1,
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

/** 不足量から算出したパック数を追加前に変更できる */
export const MultiplePacks: Story = {
  args: {
    candidates: candidates.map((candidate) => ({
      ...candidate,
      desiredUnits: candidate.reason === "short" ? 3 : 1,
    })),
  },
};

export const Saving: Story = {
  args: { isSaving: true },
};

/** すべて買い物リストに追加済み */
export const AllPlanned: Story = {
  args: {
    candidates: candidates.map((candidate) => ({ ...candidate, alreadyPlanned: true })),
  },
};

/** 1 日分をまとめて追加するとき（#1347）。見出しを差し替え、候補ごとに使うレシピ名を出す */
export const Daily: Story = {
  args: {
    title: "12/8 (火) の食材を買い物リストへ",
    candidates: [
      { ...candidates[0]!, recipeNames: ["卵焼き", "親子丼"] },
      { ...candidates[1]!, recipeNames: ["親子丼"] },
      { ...candidates[2]!, recipeNames: ["親子丼", "お吸い物"] },
    ],
  },
};
