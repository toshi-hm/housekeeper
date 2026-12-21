import type { Meta, StoryObj } from "@storybook/react";

import { NotificationSettings } from "./NotificationSettings";

const meta = {
  component: NotificationSettings,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof NotificationSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
