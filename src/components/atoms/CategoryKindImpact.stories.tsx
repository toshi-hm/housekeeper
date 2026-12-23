import type { Decorator, Meta, StoryObj } from "@storybook/react";

import { CategoryKindImpact } from "./CategoryKindImpact";

const meta = {
  component: CategoryKindImpact,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  args: { id: "category-kind-impact", kind: "daily_goods", count: 4 },
} satisfies Meta<typeof CategoryKindImpact>;

export default meta;
type Story = StoryObj<typeof meta>;

const DarkSurface: Decorator = (Story) => (
  <div className="dark bg-background p-4 text-foreground">
    <Story />
  </div>
);

export const ToDailyGoods: Story = {};
export const ToFood: Story = { args: { kind: "food" } };
export const ToDailyGoodsDark: Story = { decorators: [DarkSurface] };
