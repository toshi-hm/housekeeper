import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { menuDayQueryKey } from "@/hooks/useMenus";
import { addDaysToKey } from "@/lib/menuFormat";
import type { MenuDay } from "@/types/menu";

import { DailyMenuView } from "./DailyMenuView";
import { emptyMenuDay, MENU_FIXTURE_DATE, menuFixtureDay, menuFixtureItems } from "./menu.fixtures";

/** Supabase に接続しないため、表示する日と前後の日をキャッシュに入れておく */
const withMenuCache =
  (day: MenuDay | null): Decorator =>
  (Story) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    if (day) queryClient.setQueryData(menuDayQueryKey(MENU_FIXTURE_DATE), day);
    for (const offset of [-1, 1]) {
      queryClient.setQueryData(
        menuDayQueryKey(addDaysToKey(MENU_FIXTURE_DATE, offset)),
        emptyMenuDay,
      );
    }
    queryClient.setQueryData(["items", {}, "created_at"], menuFixtureItems);
    return (
      <QueryClientProvider client={queryClient}>
        <div className="w-[360px]">
          <Story />
        </div>
      </QueryClientProvider>
    );
  };

const meta = {
  component: DailyMenuView,
  tags: ["autodocs"],
  args: {
    date: MENU_FIXTURE_DATE,
    today: MENU_FIXTURE_DATE,
    onDateChange: () => {},
  },
} satisfies Meta<typeof DailyMenuView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [withMenuCache(menuFixtureDay)],
};

export const EmptyDay: Story = {
  decorators: [withMenuCache(emptyMenuDay)],
};

export const OtherDay: Story = {
  args: { today: addDaysToKey(MENU_FIXTURE_DATE, -2) },
  decorators: [withMenuCache(menuFixtureDay)],
};

// キャッシュなし: Supabase に接続できないため読み込み中 → エラー表示になる
export const Loading: Story = {
  decorators: [withMenuCache(null)],
};
