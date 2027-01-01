import { beforeEach, describe, expect, mock, test } from "bun:test";
import { z } from "zod";

import { type Item, type ItemFormValues, itemLotSchema } from "@/types/item";
import {
  computeMonthlySpending,
  computeMonthlyWasteStats,
  computeStorePriceComparisons,
} from "@/types/stats";

interface Row {
  id: string;
  [key: string]: unknown;
}

// Apply the real hooks' filters and writes so assertions observe persisted history and stock.
let tables: Record<string, Row[]>;
let failLotReset = false;
const from = (table: string) => {
  let matches = (_row: Row) => true;
  let operation = "select";
  let payload: Row | Record<string, unknown> = {};
  let maximum = Infinity;
  let countOnly = false;
  let sort = (_a: Row, _b: Row) => 0;
  const filter = (predicate: (row: Row) => boolean) => {
    const previous = matches;
    matches = (row) => previous(row) && predicate(row);
    return builder;
  };
  const execute = () => {
    let rows = tables[table].filter(matches).sort(sort).slice(0, maximum);
    if (operation === "update") {
      if (table === "item_lots" && failLotReset) {
        return { data: null, error: { message: "reset failed" }, count: null };
      }
      for (const row of rows) Object.assign(row, payload);
    }
    if (operation === "delete") tables[table] = tables[table].filter((row) => !rows.includes(row));
    if (operation === "insert") {
      const row = { id: crypto.randomUUID(), created_at: "2026-12-01T00:00:00Z", ...payload };
      tables[table].push(row);
      rows = [row];
    }
    return { data: countOnly ? null : rows, error: null, count: rows.length };
  };
  const builder = {
    select: (_columns?: string, options?: { head?: boolean }) => {
      countOnly = options?.head ?? false;
      return builder;
    },
    eq: (key: string, value: unknown) => filter((row) => row[key] === value),
    in: (key: string, values: unknown[]) => filter((row) => values.includes(row[key])),
    is: (key: string, value: unknown) => filter((row) => (row[key] ?? null) === value),
    not: (key: string, _operator: string, value: unknown) =>
      filter((row) => (row[key] ?? null) !== value),
    gte: (key: string, value: string) =>
      filter((row) => typeof row[key] === "string" && row[key] >= value),
    or: (expression: string) => {
      if (expression === "deletion_reason.is.null,deletion_reason.neq.expired_waste") {
        return filter((row) => row.deletion_reason !== "expired_waste");
      }
      // The repeat-waste regression below searches only by this barcode.
      expect(expression).toBe('barcode.eq."123456"');
      return filter((row) => row.barcode === "123456");
    },
    order: (key: string, { ascending }: { ascending: boolean }) => {
      sort = (a, b) =>
        String(a[key] ?? "").localeCompare(String(b[key] ?? "")) * (ascending ? 1 : -1);
      return builder;
    },
    limit: (value: number) => {
      maximum = value;
      return builder;
    },
    insert: (value: Record<string, unknown>) => {
      operation = "insert";
      payload = value;
      return builder;
    },
    update: (value: Record<string, unknown>) => {
      operation = "update";
      payload = value;
      return builder;
    },
    delete: () => {
      operation = "delete";
      return builder;
    },
    single: async () => {
      const result = execute();
      return { ...result, data: result.data?.[0] ?? null };
    },
    maybeSingle: async () => {
      const result = execute();
      return { ...result, data: result.data?.[0] ?? null };
    },
    then: (resolve: (result: ReturnType<typeof execute>) => void) =>
      Promise.resolve(execute()).then(resolve),
  };
  return builder;
};

mock.module("@/lib/supabase", () => ({
  supabase: {
    from,
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
  },
}));

const { createItem, countRecentExpiredWaste } = await import("@/hooks/useItems");
const { purchaseShoppingItem } = await import("@/hooks/useShoppingList");

const values: ItemFormValues = {
  name: "Milk",
  barcode: "123456",
  units: 2,
  content_amount: 100,
  content_unit: "ml",
  purchase_date: "2026-12-01",
  expiry_date: "2026-12-30",
  unit_price: 300,
  store_name: "New store",
};
const historyLotSchema = itemLotSchema
  .pick({ units: true, opened_remaining: true, created_at: true })
  .extend({
    item_id: z.string(),
    purchased_units: z.number(),
    unit_price: z.number().nullable(),
    purchase_date: z.string().nullable(),
    store_name: z.string().nullable(),
  });
const now = new Date(2026, 11, 21);
const seed = (reason: Item["deletion_reason"]) => {
  tables.items.push({
    id: "old",
    name: "Milk",
    barcode: "123456",
    user_id: "user-1",
    category_id: null,
    content_amount: 100,
    content_unit: "ml",
    units: 3,
    opened_remaining: 50,
    deleted_at: new Date().toISOString(),
    deletion_reason: reason,
    expiry_date: "2026-11-20",
    image_path: "old.jpg",
  });
  tables.item_lots.push({
    id: "old-lot",
    item_id: "old",
    units: 3,
    opened_remaining: 50,
    purchased_units: 4,
    unit_price: 200,
    purchase_date: "2026-11-01",
    expiry_date: "2026-11-20",
    store_name: "Old store",
    created_at: "2026-11-01T00:00:00Z",
  });
};

beforeEach(() => {
  tables = { items: [], item_lots: [], shopping_list_items: [] };
  failLotReset = false;
});

for (const path of ["registration", "barcode purchase", "linked purchase"] as const) {
  const purchase = async (itemValues = values) => {
    if (path === "registration") return createItem({ values: itemValues });
    tables.shopping_list_items.push({
      id: "shopping-1",
      linked_item_id: path === "linked purchase" ? "old" : null,
      created_item_id: null,
    });
    return purchaseShoppingItem({ shoppingItemId: "shopping-1", itemValues });
  };
  describe(`${path}: history preservation (#1389)`, () => {
    for (const reason of [null, "consumed", "other"] as const) {
      test(`revives ${reason} without deleting purchase history or counting old stock`, async () => {
        seed(reason);
        const oldHistory = { ...tables.item_lots[0] };
        const result = await purchase();
        expect(result.id).toBe("old");
        expect(result._revived).toBe(true);
        expect(tables.item_lots[0]).toEqual({ ...oldHistory, units: 0, opened_remaining: null });
        expect(tables.items[0]).toMatchObject({
          units: 2,
          opened_remaining: null,
          expiry_date: "2026-12-30",
          image_path: "old.jpg",
        });
        const lots = historyLotSchema.array().parse(tables.item_lots);
        expect(computeMonthlySpending(lots, 2, now).map((entry) => entry.total)).toEqual([
          800, 600,
        ]);
        expect(computeStorePriceComparisons(lots, { old: "Milk" })[0]?.stores).toHaveLength(2);
      });
    }
    for (const state of ["active", "archived"] as const) {
      test(`saves an entered warranty and keeps the old one otherwise: ${state} (#1502)`, async () => {
        seed(null);
        Object.assign(tables.items[0], {
          warranty_until: "2026-12-31",
          ...(state === "active" ? { deleted_at: null } : {}),
        });
        await purchase({ ...values, warranty_until: "" });
        expect(tables.items[0].warranty_until).toBe("2026-12-31");
        tables.shopping_list_items = [];
        await purchase({ ...values, warranty_until: "2028-01-31" });
        expect(tables.items[0].warranty_until).toBe("2028-01-31");
      });
    }
    test("adds to existing active stock without clearing its lots", async () => {
      seed(null);
      tables.items[0].deleted_at = null;
      const oldLot = { ...tables.item_lots[0] };
      const result = await purchase();
      expect(result.id).toBe("old");
      expect(result._stacked).toBe(true);
      expect(tables.item_lots[0]).toEqual(oldLot);
      expect(tables.items[0]).toMatchObject({
        units: 5,
        opened_remaining: 50,
        expiry_date: "2026-11-20",
      });
    });
    test("keeps expired-waste snapshots and their estimated value while creating fresh stock", async () => {
      seed("expired_waste");
      const oldItem = { ...tables.items[0] };
      const oldLot = { ...tables.item_lots[0] };
      const result = await purchase();
      expect(result.id).not.toBe("old");
      expect(result._revived).toBeUndefined();
      expect(tables.items[0]).toEqual(oldItem);
      expect(tables.item_lots[0]).toEqual(oldLot);
      expect(tables.items.filter((row) => !row.deleted_at)).toHaveLength(1);
      expect(tables.items.find((row) => row.id === result.id)).toMatchObject({
        units: 2,
        expiry_date: "2026-12-30",
      });
      const lots = historyLotSchema.array().parse(tables.item_lots);
      expect(computeMonthlySpending(lots, 2, now).map((entry) => entry.total)).toEqual([800, 600]);
      const waste = computeMonthlyWasteStats(
        [{ id: "old", category_id: null, content_amount: 100, deleted_at: "2026-11-21" }],
        lots,
        {},
        2,
        now,
      );
      expect(waste[0]).toMatchObject({ total: 1, estimatedValue: 500 });
      // A second waste event for the same barcode must remain independently countable.
      Object.assign(
        tables.items.find((row) => row.id === result.id)!,
        {
          deleted_at: new Date().toISOString(),
          deletion_reason: "expired_waste",
        },
      );
      expect(await countRecentExpiredWaste({ barcode: "123456" })).toBe(2);
      if (path !== "registration") {
        expect(tables.shopping_list_items[0]).toMatchObject({
          status: "purchased",
          created_item_id: result.id,
        });
      }
    });
    test("a failed old-stock reset does not revive the item or add a purchase lot", async () => {
      seed("other");
      failLotReset = true;
      await expect(purchase()).rejects.toMatchObject({ message: "reset failed" });
      expect(tables.items[0].deleted_at).toBeTruthy();
      expect(tables.item_lots).toHaveLength(1);
      expect(tables.item_lots[0].units).toBe(3);
    });
  });
}

describe("barcode variants during purchase (#1414)", () => {
  const barcodes = ["012345678905", "0012345678905", "00012345678905"];

  // 以前の不具合で表記違いの重複が既にある場合は、フォームに自動入力した商品に積み増す。
  test("stacks onto the most recently updated item when variants are already duplicated", async () => {
    seed(null);
    Object.assign(tables.items[0], {
      barcode: barcodes[1],
      deleted_at: null,
      updated_at: "2026-11-01T00:00:00Z",
    });
    tables.items.push({
      ...tables.items[0],
      id: "newer",
      barcode: barcodes[0],
      updated_at: "2026-12-01T00:00:00Z",
    });
    tables.shopping_list_items.push({
      id: "shopping-duplicates",
      linked_item_id: null,
      created_item_id: null,
    });

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-duplicates",
      itemValues: { ...values, barcode: barcodes[2] },
    });

    expect(result.id).toBe("newer");
    expect(tables.items).toHaveLength(2);
    expect(tables.item_lots.at(-1)).toMatchObject({ item_id: "newer", units: 2 });
  });

  test("saves the pin with the location, and keeps it when the input has none (#1523)", async () => {
    seed(null);
    Object.assign(tables.items[0], {
      deleted_at: null,
      storage_location_id: "loc-1",
      pin_x: 0.3,
      pin_y: 0.4,
    });
    const purchase = (itemValues: ItemFormValues) => {
      tables.shopping_list_items = [
        { id: "shopping-pin", linked_item_id: "old", created_item_id: null },
      ];
      return purchaseShoppingItem({
        shoppingItemId: "shopping-pin",
        itemValues,
        applyMergeFields: true,
      });
    };

    await purchase({ ...values, storage_location_id: "loc-1" });
    expect(tables.items[0]).toMatchObject({ pin_x: 0.3, pin_y: 0.4 });

    await purchase({ ...values, storage_location_id: "loc-2", pin_x: null, pin_y: null });
    expect(tables.items[0]).toMatchObject({
      storage_location_id: "loc-2",
      pin_x: null,
      pin_y: null,
    });

    await purchase({ ...values, storage_location_id: "loc-2", pin_x: 0.8, pin_y: 0.9 });
    expect(tables.items[0]).toMatchObject({ pin_x: 0.8, pin_y: 0.9 });
  });

  test("revives the most recently updated archived item, as registration does (#1502)", async () => {
    seed(null);
    tables.items[0].updated_at = "2026-11-01T00:00:00Z";
    tables.items.push({ ...tables.items[0], id: "newer", updated_at: "2026-12-01T00:00:00Z" });
    tables.shopping_list_items.push({
      id: "shopping-archived",
      linked_item_id: null,
      created_item_id: null,
    });

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-archived",
      itemValues: values,
    });

    expect(result.id).toBe("newer");
  });

  for (const scanned of barcodes) {
    for (const stored of barcodes) {
      for (const state of ["active", null, "consumed", "other", "expired_waste"] as const) {
        test(`${scanned} matches ${stored}: ${state}`, async () => {
          seed(state === "active" ? null : state);
          tables.items[0].barcode = stored;
          if (state === "active") tables.items[0].deleted_at = null;
          const oldItem = { ...tables.items[0] };
          const oldLot = { ...tables.item_lots[0] };
          tables.shopping_list_items.push({
            id: "shopping-variants",
            linked_item_id: null,
            created_item_id: null,
          });

          const result = await purchaseShoppingItem({
            shoppingItemId: "shopping-variants",
            itemValues: { ...values, barcode: scanned },
          });

          expect(tables.shopping_list_items[0]).toMatchObject({
            status: "purchased",
            created_item_id: result.id,
          });
          expect(tables.item_lots).toHaveLength(2);
          expect(tables.item_lots[1]).toMatchObject({ item_id: result.id, units: 2 });
          if (state === "expired_waste") {
            expect(result.id).not.toBe("old");
            expect(result._revived).toBeUndefined();
            expect(tables.items).toHaveLength(2);
            expect(tables.items[0]).toEqual(oldItem);
            expect(tables.item_lots[0]).toEqual(oldLot);
          } else {
            expect(result.id).toBe("old");
            expect(tables.items).toHaveLength(1);
            expect(tables.items[0]).toMatchObject({
              barcode: stored,
              user_id: oldItem.user_id,
              deleted_at: null,
              units: state === "active" ? 5 : 2,
            });
            if (state === "active") {
              expect(result._stacked).toBe(true);
              expect(tables.item_lots[0]).toEqual(oldLot);
            } else {
              expect(result._revived).toBe(true);
              expect(tables.item_lots[0]).toEqual({
                ...oldLot,
                units: 0,
                opened_remaining: null,
              });
            }
          }
        });
      }
    }
  }
});
