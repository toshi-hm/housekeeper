import type { Meta, StoryObj } from "@storybook/react";

import { MenuMealSection } from "./MenuMealSection";

const meta = {
  component: MenuMealSection,
  tags: ["autodocs"],
} satisfies Meta<typeof MenuMealSection>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    slot: "dinner",
    isEmpty: false,
    children: <div className="rounded-lg border p-4">鮭の塩焼き</div>,
  },
};

export const Empty: Story = {
  args: { slot: "breakfast", isEmpty: true },
};

export const Lunch: Story = {
  args: {
    slot: "lunch",
    isEmpty: false,
    children: <div className="rounded-lg border p-4">親子丼</div>,
  },
};
