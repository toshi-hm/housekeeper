import type { Meta, StoryObj } from "@storybook/react";

import { withRouter } from "../../../.storybook/routerDecorator";
import { PasswordResetPanel } from "./PasswordResetPanel";

const meta = {
  component: PasswordResetPanel,
  tags: ["autodocs"],
  decorators: [withRouter],
} satisfies Meta<typeof PasswordResetPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { tokenHash: "story-token-hash" } };

export const InvalidLink: Story = { args: { tokenHash: null } };
