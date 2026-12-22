import { type Category, type Item, resolveItemType } from "@/types/item";

export const isWarrantyDue = (
  item: Pick<Item, "warranty_until" | "item_type" | "units" | "opened_remaining" | "deleted_at">,
  category?: Pick<Category, "kind"> | null,
  today = new Date(),
): boolean => {
  if (!item.warranty_until || item.deleted_at || resolveItemType(item, category) !== "daily_goods")
    return false;
  if (item.units <= 0 && (item.opened_remaining ?? 0) <= 0) return false;
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const days = (Date.parse(item.warranty_until) - start) / 86_400_000;
  return days >= 0 && days <= 30;
};
