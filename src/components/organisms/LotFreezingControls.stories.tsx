import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { FREEZING_KEY } from "@/hooks/useLotFreezing";
import type { Item, ItemLot } from "@/types/item";

import { LotFreezingControls } from "./LotFreezingControls";

const item: Item = {
  id: "item-1",
  user_id: "user-1",
  name: "Bread",
  units: 1,
  content_amount: 1,
  content_unit: "個",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};
const lot: ItemLot = {
  id: "lot-1",
  item_id: item.id,
  user_id: item.user_id,
  units: 1,
  expiry_date: "2026-12-20",
  created_at: item.created_at,
  updated_at: item.updated_at,
};
const meta = {
  component: LotFreezingControls,
  tags: ["autodocs"],
  args: { item, lot },
  decorators: [
    (Story, context) => {
      const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
      client.setQueryData(
        [...FREEZING_KEY, lot.id],
        context.id.endsWith("--with-history")
          ? [
              {
                id: "event-1",
                lot_id: lot.id,
                origin_lot_id: null,
                household_id: "household-1",
                item_name: item.name,
                action: "frozen",
                occurred_at: "2026-12-18T12:00:00Z",
                original_expiry_date: "2026-12-20",
                effective_expiry_date: "2027-01-01",
                freeze_days: 14,
                thaw_days: 2,
              },
            ]
          : [],
      );
      return (
        <QueryClientProvider client={client}>
          <Story />
        </QueryClientProvider>
      );
    },
  ],
} satisfies Meta<typeof LotFreezingControls>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Frozen: Story = {
  args: {
    lot: {
      ...lot,
      frozen_at: "2026-12-18T12:00:00Z",
      freeze_days: 14,
      thaw_days: 2,
      effective_expiry_date: "2027-01-01",
    },
  },
};
export const Thawed: Story = {
  args: {
    lot: {
      ...lot,
      frozen_at: "2026-12-18T12:00:00Z",
      thawed_at: "2026-12-22T12:00:00Z",
      freeze_days: 14,
      thaw_days: 1,
      effective_expiry_date: "2026-12-23",
    },
  },
};
export const Depleted: Story = { args: { lot: { ...lot, units: 0 } } };
export const DailyGoods: Story = { args: { item: { ...item, item_type: "daily_goods" } } };

const pack: ItemLot = { ...lot, units: 6 };
export const MultipleUnits: Story = { args: { lot: pack } };
export const MultipleUnitsOpened: Story = { args: { lot: { ...pack, opened_remaining: 0.5 } } };

export const WithHistory: Story = { args: Frozen.args };

const DarkSurface: Decorator = (Story) => (
  <div className="dark bg-background p-4 text-foreground">
    <Story />
  </div>
);

export const ExpiringSoon: Story = { args: { ...Thawed.args, expiryStatus: "expiring-soon" } };
export const Expired: Story = { args: { ...Thawed.args, expiryStatus: "expired" } };
export const ExpiringSoonDark: Story = { ...ExpiringSoon, decorators: [DarkSurface] };
export const ExpiredDark: Story = { ...Expired, decorators: [DarkSurface] };
