import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { NotificationPreferences } from "@/types/user";

import { NotificationSettings } from "./NotificationSettings";

/** 通信せずに、読み込み済み・読み込み中の表示を固定する。 */
const withPreferences =
  (prefs: Partial<NotificationPreferences> | "loading"): Decorator =>
  (Story) => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity, queryFn: () => new Promise(() => {}) },
      },
    });
    client.setQueryDefaults(["notification-preferences"], { enabled: false });
    client.setQueryData(["notification-failures"], []);
    if (prefs !== "loading") client.setQueryData(["notification-preferences"], prefs);
    return (
      <QueryClientProvider client={client}>
        <Story />
      </QueryClientProvider>
    );
  };

const meta = {
  component: NotificationSettings,
  tags: ["autodocs"],
} satisfies Meta<typeof NotificationSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [
    withPreferences({
      user_id: "user-1",
      threshold_days: 3,
      notify_at: "08:00",
      timezone: "Asia/Tokyo",
    }),
  ],
};

// #1458: 保存済みの値を読み込むまで、既定値の入ったフォームは出さない
export const Loading: Story = {
  decorators: [withPreferences("loading")],
  parameters: { layout: "padded" },
};
