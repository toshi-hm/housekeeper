import type { Meta, StoryObj } from "@storybook/react";

import { ItemWarranty } from "./ItemWarranty";

const meta = {
  component: ItemWarranty,
  tags: ["autodocs"],
  args: {
    item: {
      id: "warranty-story",
      user_id: "story-user",
      name: "Vacuum",
      item_type: "daily_goods",
      units: 1,
      content_amount: 1,
      content_unit: "個",
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
      warranty_until: "2027-01-20",
    },
  },
} satisfies Meta<typeof ItemWarranty>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const NoWarranty: Story = { args: { item: { ...meta.args.item, warranty_until: null } } };
export const Expired: Story = {
  args: { item: { ...meta.args.item, warranty_until: "2020-01-01" } },
};
