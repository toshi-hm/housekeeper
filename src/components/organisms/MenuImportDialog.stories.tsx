import type { Meta, StoryObj } from "@storybook/react";

import { MenuImportDialog } from "./MenuImportDialog";

const meta = {
  component: MenuImportDialog,
  tags: ["autodocs"],
  args: {
    open: true,
    onClose: () => {},
    onImported: () => {},
  },
} satisfies Meta<typeof MenuImportDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

// 貼り付け → 確認 → プレビューの流れは操作で確認する（登録は Supabase 未接続のためエラー toast）。
export const Default: Story = {};

export const Closed: Story = {
  args: { open: false },
};
