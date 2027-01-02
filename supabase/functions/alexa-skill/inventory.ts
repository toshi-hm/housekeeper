import { fetchAllPages } from "../_shared/pagination.ts";
import { dropExpiryForDailyGoods } from "../_shared/itemType.ts";
import { getUsedUpAt, type UsedUpFields } from "../_shared/usedUp.ts";
import { z } from "npm:zod@4";
import type { InventoryItem, RecentlyConsumedItem } from "./types.ts";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
export type { RemainingFields } from "./inventory-formatters.ts";
export { formatExpiryDate, formatTotalRemaining } from "./inventory-formatters.ts";

const ITEM_SELECT =
  "id, name, category_id, storage_location_id, units, content_amount, content_unit, opened_remaining, expiry_date, deleted_at, item_type, categories(name, kind), storage_locations(name)";

const itemTypeSchema = z.enum(["food", "daily_goods"]).nullable();
const categorySchema = z.object({ name: z.string(), kind: itemTypeSchema });
const storageLocationSchema = z.object({ name: z.string() });

const inventoryItemSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    category_id: z.string().nullable(),
    storage_location_id: z.string().nullable(),
    units: z.number(),
    content_amount: z.number(),
    content_unit: z.string(),
    opened_remaining: z.number().nullable(),
    expiry_date: z.string().nullable(),
    deleted_at: z.string().nullable(),
    item_type: itemTypeSchema,
    categories: z.union([categorySchema, z.array(categorySchema)]).nullable(),
    storage_locations: z.union([storageLocationSchema, z.array(storageLocationSchema)]).nullable(),
  })
  .transform((item): InventoryItem => ({
    ...item,
    categories: Array.isArray(item.categories) ? (item.categories[0] ?? null) : item.categories,
    storage_locations: Array.isArray(item.storage_locations)
      ? (item.storage_locations[0] ?? null)
      : item.storage_locations,
  }));

const recentItemSchema = z.object({
  name: z.string(),
  units: z.number(),
  opened_remaining: z.number().nullable(),
  deleted_at: z.string().nullable(),
  deletion_reason: z.string().nullable(),
});
const recentlyConsumedRowSchema = z
  .object({
    item_id: z.string(),
    occurred_at: z.string(),
    items: z.union([recentItemSchema, z.array(recentItemSchema)]).nullable(),
  })
  .transform((row) => ({
    ...row,
    items: Array.isArray(row.items) ? (row.items[0] ?? null) : row.items,
  }));

export const fetchAllItems = async (supabase: SupabaseClient): Promise<InventoryItem[] | null> => {
  try {
    // #695: mirrors the #669 fix — a single unbounded select silently
    // truncates once a user's items exceed PostgREST's row cap (default
    // 1000). Page through with a stable order instead.
    const items = await fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from("items")
        .select(ITEM_SELECT)
        .is("deleted_at", null)
        .order("id", { ascending: true })
        .range(from, to);
      if (error) throw error;
      return z.array(inventoryItemSchema).parse(data ?? []);
    });
    // #966: a category (or item) switched to daily_goods after the fact can
    // still have a stale expiry_date left over from when it was food.
    return dropExpiryForDailyGoods(items);
  } catch (error) {
    console.error("[inventory] fetchAllItems error:", error);
    return null;
  }
};

export const fetchRecentlyConsumedItems = async (
  supabase: SupabaseClient,
): Promise<RecentlyConsumedItem[] | null> => {
  const twoMonthsAgo = new Date();
  twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);

  // Fetch recent consumption logs joined with item state.
  // units_after in consumption_logs reflects lot-level units, not the whole item,
  // so we include the item's current stock to determine if it's fully used up.
  let data: Array<{
    item_id: string;
    occurred_at: string;
    items: ({ name: string } & UsedUpFields) | null;
  }>;
  try {
    // #695: mirrors the #669 fix — page through with a stable order
    // (occurred_at desc, id as tiebreaker) instead of a single unbounded
    // select, which silently truncates past PostgREST's row cap.
    data = await fetchAllPages(async (from, to) => {
      const { data, error } = await supabase
        .from("consumption_logs")
        .select(
          "item_id, occurred_at, items(name, units, opened_remaining, deleted_at, deletion_reason)",
        )
        .gte("occurred_at", twoMonthsAgo.toISOString())
        .order("occurred_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to);
      if (error) throw error;
      return z.array(recentlyConsumedRowSchema).parse(data ?? []);
    });
  } catch (error) {
    console.error("[inventory] fetchRecentlyConsumedItems error:", error);
    return null;
  }

  // Keep only items that were really used up, not ones thrown away or archived.
  // Deduplicate: keep the most recent consumption event per item.
  const seen = new Set<string>();
  const result: RecentlyConsumedItem[] = [];
  for (const row of data) {
    const item = row.items;
    if (!item || seen.has(row.item_id)) continue;
    const usedUpAt = getUsedUpAt(item, row.occurred_at);
    if (usedUpAt !== null) {
      seen.add(row.item_id);
      result.push({
        item_id: row.item_id,
        item_name: item.name,
        last_consumed_at: usedUpAt,
      });
    }
  }
  return result;
};

const normalizeLocationName = (name: string): string =>
  name.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");

/**
 * 聞き取った言葉に合う保管場所の名前を返す（#1602）。全角・半角と空白の違いは無視する。
 * 完全一致があればそれだけ、なければ「冷蔵庫」→「冷蔵庫（上段）」のような部分一致をすべて返す。
 */
export const matchLocationNames = (names: string[], spoken: string): string[] => {
  const target = normalizeLocationName(spoken);
  if (!target) return [];
  const exact = names.filter((name) => normalizeLocationName(name) === target);
  if (exact.length > 0) return exact;
  return names.filter((name) => {
    const candidate = normalizeLocationName(name);
    return candidate !== "" && (candidate.includes(target) || target.includes(candidate));
  });
};

export interface LocationItems {
  /** 聞き取った言葉に合った保管場所の名前。なければ空。 */
  locationNames: string[];
  items: InventoryItem[];
}

export const fetchItemsByLocation = async (
  supabase: SupabaseClient,
  spokenLocation: string,
): Promise<LocationItems | null> => {
  const { data, error } = await supabase.from("storage_locations").select("name");
  if (error) {
    console.error("[inventory] fetchItemsByLocation error:", error);
    return null;
  }
  const names = z
    .array(storageLocationSchema)
    .parse(data ?? [])
    .map((row) => row.name);
  const locationNames = matchLocationNames(names, spokenLocation);
  if (locationNames.length === 0) return { locationNames, items: [] };

  const items = await fetchAllItems(supabase);
  if (!items) return null;
  return {
    locationNames,
    // 使い切ったアイテムも行は残るため、在庫のあるものだけに絞る。
    items: items.filter(
      (item) =>
        item.storage_locations &&
        locationNames.includes(item.storage_locations.name) &&
        (item.units > 0 || (item.opened_remaining ?? 0) > 0),
    ),
  };
};
