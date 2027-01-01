import type { Meta, StoryObj } from "@storybook/react";

import { PasswordField } from "./PasswordField";

const meta = {
  component: PasswordField,
  tags: ["autodocs"],
  args: { id: "newPassword", label: "New Password", value: "", onChange: () => {} },
} satisfies Meta<typeof PasswordField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Error: Story = {
  args: { value: "short", error: "Please enter at least 8 characters" },
};
