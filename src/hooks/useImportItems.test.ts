import { beforeEach, describe, expect, mock, test } from "bun:test";

import type { ImportItemInput } from "@/lib/export";

interface RpcResponse {
  data: unknown;
  error: unknown;
}

let rpcResponse: RpcResponse = { data: [], error: null };
const rpcMock = mock(() => Promise.resolve(rpcResponse));
let failedItemId: string | null = null;
let updatedItemIds: string[] = [];
// Exercise the actual resync through its I/O boundary. Spying on its ESM export
// depends on whether another test has already imported and restored that module.
const lotReadMock = mock((_column: string, itemId: string) =>
  Promise.resolve({
    data: [],
    error: itemId === failedItemId ? new Error("sync failed") : null,
  }),
);
const fromMock = mock((table: string) => ({
  select: () => ({
    eq:
      table === "item_lots"
        ? lotReadMock
        : () => ({ single: async () => ({ data: { content_amount: 1000 }, error: null }) }),
  }),
  update: () => ({
    eq: async (_column: string, itemId: string) => {
      updatedItemIds.push(itemId);
      return { error: null };
    },
  }),
}));

mock.module("@/lib/supabase", () => ({
  supabase: { rpc: rpcMock, from: fromMock },
}));

const { importItems } = await import("@/hooks/useImportItems");

const makeImportItem = (overrides: Partial<ImportItemInput> = {}): ImportItemInput => ({
  name: "牛乳",
  barcode: null,
  content_amount: 1000,
  content_unit: "mL",
  notes: null,
  minimum_stock: null,
  lots: [
    { units: 1, opened_remaining: null, unit_price: null, purchase_date: null, expiry_date: null },
  ],
  ...overrides,
});

beforeEach(() => {
  rpcResponse = { data: [], error: null };
  rpcMock.mockClear();
  lotReadMock.mockClear();
  failedItemId = null;
  updatedItemIds = [];
});

// #694: importItems now delegates the whole batch to a single atomic RPC
// (import_items_batch) instead of looping over separate Supabase calls per
// item — a mid-batch failure can no longer leave a partial, re-importable
// state behind. These tests exercise the client-side result aggregation and
// the post-commit aggregate resync, not the SQL transaction itself (that
// isn't runnable in this sandbox — see supabase/tests/database for the RLS
// pgTAP suite this project already uses for DB-level coverage).
//
// #693: ImportItemInput carries a `lots` array (not flat units/expiry_date
// fields) so a single item can restore multiple lots — see makeImportItem.
describe("importItems", () => {
  test("RPCの結果からcreated/updated/skippedの件数を集計する", async () => {
    rpcResponse = {
      data: [
        { item_id: "item-1", action: "created" },
        { item_id: "item-2", action: "updated" },
        { item_id: "item-3", action: "skipped" },
      ],
      error: null,
    };

    const result = await importItems({
      items: [makeImportItem(), makeImportItem(), makeImportItem()],
      duplicateStrategy: "overwrite",
    });

    expect(result).toEqual({ createdCount: 1, updatedCount: 1, skippedCount: 1 });
  });

  test("バッチ全体（複数ロットを含む）を1回のRPC呼び出しに渡す", async () => {
    const items = [
      makeImportItem({
        barcode: "123",
        lots: [
          {
            units: 1,
            opened_remaining: null,
            unit_price: null,
            purchase_date: "2026-07-01",
            expiry_date: "2026-08-01",
          },
          {
            units: 1,
            opened_remaining: null,
            unit_price: null,
            purchase_date: "2026-07-10",
            expiry_date: "2026-09-15",
          },
        ],
      }),
    ];
    await importItems({ items, duplicateStrategy: "skip" });

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock.mock.calls[0]).toEqual([
      "import_items_batch",
      { p_items: items, p_duplicate_strategy: "skip" },
    ]);
  });

  test("skipped以外の各アイテムに対してsyncItemAggregateを呼ぶ（skippedは呼ばない）", async () => {
    rpcResponse = {
      data: [
        { item_id: "item-1", action: "created" },
        { item_id: "item-2", action: "updated" },
        { item_id: "item-3", action: "skipped" },
      ],
      error: null,
    };

    await importItems({
      items: [makeImportItem(), makeImportItem(), makeImportItem()],
      duplicateStrategy: "overwrite",
    });

    expect(lotReadMock).toHaveBeenCalledTimes(2);
    expect(lotReadMock).toHaveBeenCalledWith("item_id", "item-1");
    expect(lotReadMock).toHaveBeenCalledWith("item_id", "item-2");
    expect(lotReadMock).not.toHaveBeenCalledWith("item_id", "item-3");
    expect(updatedItemIds.toSorted()).toEqual(["item-1", "item-2"]);
  });

  test("RPCがエラーを返した場合は何も反映されず例外を投げる", async () => {
    rpcResponse = { data: null, error: { message: "batch failed" } };

    await expect(
      importItems({ items: [makeImportItem()], duplicateStrategy: "skip" }),
    ).rejects.toThrow("batch failed");

    expect(lotReadMock).not.toHaveBeenCalled();
  });

  test("1件のsyncItemAggregate失敗が他のアイテムの集計結果に影響しない", async () => {
    rpcResponse = {
      data: [
        { item_id: "item-1", action: "created" },
        { item_id: "item-2", action: "created" },
      ],
      error: null,
    };
    failedItemId = "item-1";

    const result = await importItems({
      items: [makeImportItem(), makeImportItem()],
      duplicateStrategy: "skip",
    });

    expect(result).toEqual({ createdCount: 2, updatedCount: 0, skippedCount: 0 });
    expect(lotReadMock).toHaveBeenCalledTimes(2);
    expect(updatedItemIds).toEqual(["item-2"]);
  });

  test("warranty_until と purchased_units を追加・上書きの両方で RPC に渡す (#1435)", async () => {
    const newFormatItem = makeImportItem({
      barcode: "4901435000001",
      warranty_until: "2028-03-31",
      lots: [
        {
          units: 2,
          purchased_units: 10,
          opened_remaining: null,
          unit_price: 5000,
          purchase_date: "2026-04-01",
          expiry_date: null,
        },
      ],
    });

    await importItems({ items: [newFormatItem], duplicateStrategy: "skip" });
    await importItems({ items: [newFormatItem], duplicateStrategy: "overwrite" });

    expect(rpcMock).toHaveBeenCalledTimes(2);
    expect(rpcMock.mock.calls[0]).toEqual([
      "import_items_batch",
      { p_items: [newFormatItem], p_duplicate_strategy: "skip" },
    ]);
    expect(rpcMock.mock.calls[1]).toEqual([
      "import_items_batch",
      { p_items: [newFormatItem], p_duplicate_strategy: "overwrite" },
    ]);
  });
});
