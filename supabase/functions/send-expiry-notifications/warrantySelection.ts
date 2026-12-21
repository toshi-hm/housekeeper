import { type ItemType, resolveItemType } from "../_shared/itemType.ts";

export interface WarrantyItemRow {
  id: string;
  name: string;
  warranty_until: string;
  item_type: ItemType | null;
  categories: { kind: ItemType | null } | null;
  deleted_at: string | null;
  units: number;
  opened_remaining: number | null;
}

export const selectWarrantyItems = (rows: WarrantyItemRow[], today: string, enabled: boolean) => {
  if (!enabled) return [];
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 30);
  const until = end.toISOString().slice(0, 10);
  return rows.filter(
    (item) =>
      !item.deleted_at &&
      resolveItemType(item.item_type, item.categories?.kind) === "daily_goods" &&
      (item.units > 0 || (item.opened_remaining ?? 0) > 0) &&
      item.warranty_until >= today &&
      item.warranty_until <= until,
  );
};
