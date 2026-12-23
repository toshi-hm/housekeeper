import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";

import { FreezingDurationFields } from "./FreezingDurationFields";

const meta = {
  component: FreezingDurationFields,
  tags: ["autodocs"],
  args: { values: { freezeDays: "30", thawDays: "2" }, onChange: fn() },
} satisfies Meta<typeof FreezingDurationFields>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Thawing: Story = { args: { thawOnly: true } };
export const Invalid: Story = { args: { values: { freezeDays: "0", thawDays: "1.5" } } };
export const Pending: Story = { args: { disabled: true } };
