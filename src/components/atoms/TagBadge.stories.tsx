import type { Decorator, Meta, StoryObj } from "@storybook/react";

import { TagBadge } from "./TagBadge";

const meta = {
  component: TagBadge,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof TagBadge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { name: "オーガニック", color: "#22c55e" },
};

export const NoColor: Story = {
  args: { name: "まとめ買い", color: null },
};

export const Removable: Story = {
  args: { name: "冷凍可", color: "#3b82f6", onRemove: () => {}, removeLabel: "削除" },
};

const DarkSurface: Decorator = (Story) => (
  <div className="dark bg-background p-4 text-foreground">
    <Story />
  </div>
);

/** 利用者が選べる色のうち、文字色に使うと読めなくなる明るい色と暗い色。 */
export const UserColors: Story = {
  args: { name: "タグ" },
  render: ({ name }) => (
    <div className="flex flex-wrap gap-2">
      {["#eab308", "#06b6d4", "#8b5cf6", "#ffffff", "#000000"].map((color) => (
        <TagBadge key={color} name={name} color={color} />
      ))}
    </div>
  ),
};

export const UserColorsDark: Story = { ...UserColors, decorators: [DarkSurface] };
