import type { Meta, StoryObj } from "@storybook/react";

import { FrozenBadge } from "./FrozenBadge";

const meta = { component: FrozenBadge, tags: ["autodocs"] } satisfies Meta<typeof FrozenBadge>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = { args: { count: 1 } };
export const MixedLots: Story = { args: { count: 2 } };
export const NotFrozen: Story = { args: { count: 0 } };
