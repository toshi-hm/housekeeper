import type { Meta, StoryObj } from "@storybook/react";

import { menuImportSlotKey } from "@/lib/menuImport";
import type { MenuImportPayload } from "@/types/menu";

import { MenuImportPreview } from "./MenuImportPreview";

const payload: MenuImportPayload = {
  days: [
    {
      date: "2026-12-10",
      meals: { breakfast: [], dinner: [{ name: "鮭の塩焼き" }, { name: "味噌汁" }] },
    },
    { date: "2026-12-11", meals: { lunch: [{ name: "親子丼" }] } },
  ],
  source: "Muse",
};

const meta = {
  component: MenuImportPreview,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="w-[360px]">
        <Story />
      </div>
    ),
  ],
  args: {
    payload,
    replacements: { bySlot: {}, total: { recipes: 0, cooked: 0, withImage: 0 } },
  },
} satisfies Meta<typeof MenuImportPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 書いた枠に既存のレシピが無い */
export const Default: Story = {};

/** 既存のレシピが作った記録・写真ごと置き換わる（#1354） */
export const WithReplacements: Story = {
  args: {
    replacements: {
      bySlot: {
        [menuImportSlotKey("2026-12-10", "dinner")]: { recipes: 2, cooked: 1, withImage: 1 },
        [menuImportSlotKey("2026-12-11", "lunch")]: { recipes: 1, cooked: 0, withImage: 0 },
      },
      total: { recipes: 3, cooked: 1, withImage: 1 },
    },
  },
};

/** 既存の献立を確認中 */
export const Checking: Story = {
  args: { replacements: null },
};

/** 既存の献立を確認できなかった */
export const CheckFailed: Story = {
  args: { replacements: null, checkFailed: true },
};
