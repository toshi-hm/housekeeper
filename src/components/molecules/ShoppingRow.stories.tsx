import type { Decorator, Meta, StoryObj } from "@storybook/react";

import { ShoppingRow } from "./ShoppingRow";

const meta = {
  component: ShoppingRow,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof ShoppingRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    id: "1",
    name: "オーガニックミルク",
    desiredUnits: 2,
    onPurchase: () => {},
    onDelete: () => {},
    onEdit: () => {},
  },
};

export const AutoAdded: Story = {
  args: {
    id: "1b",
    name: "牛乳",
    desiredUnits: 1,
    isAutoAdded: true,
    onPurchase: () => {},
    onDelete: () => {},
    onEdit: () => {},
  },
};

export const WithCheapestStoreHint: Story = {
  args: {
    id: "1c",
    name: "牛乳",
    desiredUnits: 1,
    cheapestStore: { storeName: "○○スーパー", unitPrice: 248 },
    onPurchase: () => {},
    onDelete: () => {},
    onEdit: () => {},
  },
};

export const WithNote: Story = {
  args: {
    id: "2",
    name: "シャンプー",
    desiredUnits: 1,
    note: "無添加のもの",
    onPurchase: () => {},
    onDelete: () => {},
    onEdit: () => {},
  },
};

export const Purchased: Story = {
  args: {
    id: "3",
    name: "洗剤",
    desiredUnits: 3,
    isPurchased: true,
    onDelete: () => {},
  },
};

export const EditMode: Story = {
  args: {
    id: "4",
    name: "牛乳",
    desiredUnits: 2,
    note: "低脂肪",
    isEditing: true,
    onEditSave: () => {},
    onEditCancel: () => {},
  },
};

export const EditModeNoNote: Story = {
  args: {
    id: "5",
    name: "卵",
    desiredUnits: 1,
    isEditing: true,
    onEditSave: () => {},
    onEditCancel: () => {},
  },
};

export const EditModeSaving: Story = {
  args: {
    id: "6",
    name: "牛乳",
    desiredUnits: 2,
    note: "低脂肪",
    isEditing: true,
    isSaving: true,
    onEditSave: () => {},
    onEditCancel: () => {},
  },
};

export const PurchasedNoActions: Story = {
  args: {
    id: "7",
    name: "洗剤",
    desiredUnits: 1,
    isPurchased: true,
    onDelete: () => {},
  },
};

/** #980: 買い物中モードでは片手・濡れた手での操作を想定し、44pxタップターゲットに揃える。 */
export const TouchTarget: Story = {
  args: {
    id: "8",
    name: "牛乳",
    desiredUnits: 1,
    touchTarget: true,
    onPurchase: () => {},
    onDelete: () => {},
  },
};

/** #983: 「カートに入れた」の軽量チェックオフ。onToggleCartCheck指定時のみ表示する。 */
export const CartCheckOff: Story = {
  args: {
    id: "9",
    name: "牛乳",
    desiredUnits: 1,
    touchTarget: true,
    onPurchase: () => {},
    onDelete: () => {},
    onToggleCartCheck: () => {},
  },
};

export const CartCheckOffChecked: Story = {
  args: {
    id: "10",
    name: "牛乳",
    desiredUnits: 1,
    touchTarget: true,
    onPurchase: () => {},
    onDelete: () => {},
    onToggleCartCheck: () => {},
    isCartChecked: true,
  },
};

export const Swipeable: Story = {
  args: {
    id: "swipe",
    name: "牛乳",
    desiredUnits: 1,
    swipeEnabled: true,
    onPurchase: () => {},
    onDelete: () => {},
    onEdit: () => {},
  },
};

const DarkSurface: Decorator = (Story) => (
  <div className="dark bg-background p-4 text-foreground">
    <Story />
  </div>
);

export const PurchasedDark: Story = { ...Purchased, decorators: [DarkSurface] };
