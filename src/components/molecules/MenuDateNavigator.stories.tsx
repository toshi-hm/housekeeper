import type { Meta, StoryObj } from "@storybook/react";

import { MenuDateNavigator } from "./MenuDateNavigator";

const meta = {
  component: MenuDateNavigator,
  tags: ["autodocs"],
  args: {
    onPrev: () => {},
    onNext: () => {},
    onToday: () => {},
  },
} satisfies Meta<typeof MenuDateNavigator>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { date: "2026-12-08", today: "2026-12-08" },
};

export const OtherDay: Story = {
  args: { date: "2026-12-10", today: "2026-12-08" },
};
