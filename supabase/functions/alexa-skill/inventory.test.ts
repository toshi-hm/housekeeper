import assert from "node:assert/strict";

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

import {
  fetchItemsByLocation,
  fetchRecentlyConsumedItems,
  matchLocationNames,
} from "./inventory.ts";

const clientWith = (items: Record<string, unknown>): SupabaseClient => {
  const query = {
    select: () => query,
    gte: () => query,
    order: () => query,
    range: () =>
      Promise.resolve({
        data: [{ item_id: "item-1", occurred_at: "2026-12-01T00:00:00Z", items }],
        error: null,
      }),
  };
  return { from: () => query } as unknown as SupabaseClient;
};

const milk = {
  name: "牛乳",
  units: 0,
  opened_remaining: null,
  deleted_at: null,
  deletion_reason: null,
};

Deno.test("fetchRecentlyConsumedItems - 使い切ったアイテムは最後に使った日を返す", async () => {
  assert.deepStrictEqual(await fetchRecentlyConsumedItems(clientWith(milk)), [
    { item_id: "item-1", item_name: "牛乳", last_consumed_at: "2026-12-01T00:00:00Z" },
  ]);
});

Deno.test(
  "fetchRecentlyConsumedItems - 在庫が残ったまま廃棄したものは使い切り扱いにしない",
  async () => {
    const thrownAway = {
      ...milk,
      units: 1,
      deleted_at: "2026-12-20T00:00:00Z",
      deletion_reason: "expired_waste",
    };
    assert.deepStrictEqual(await fetchRecentlyConsumedItems(clientWith(thrownAway)), []);
  },
);

Deno.test("fetchRecentlyConsumedItems - 開封中の残りがあるものは使い切り扱いにしない", async () => {
  const opened = { ...milk, opened_remaining: 200 };
  assert.deepStrictEqual(await fetchRecentlyConsumedItems(clientWith(opened)), []);
});

Deno.test("matchLocationNames - 完全一致を優先し、なければ部分一致を返す (#1602)", () => {
  const names = ["冷蔵庫（上段）", "冷蔵庫（下段）", "棚 Ａ", "パントリー"];
  assert.deepStrictEqual(matchLocationNames(names, "冷蔵庫"), ["冷蔵庫（上段）", "冷蔵庫（下段）"]);
  assert.deepStrictEqual(matchLocationNames([...names, "冷蔵庫"], "冷蔵庫"), ["冷蔵庫"]);
  assert.deepStrictEqual(matchLocationNames(names, "棚a"), ["棚 Ａ"]);
  assert.deepStrictEqual(matchLocationNames(names, "台所のパントリー"), ["パントリー"]);
  assert.deepStrictEqual(matchLocationNames(names, "車庫"), []);
});

Deno.test("fetchItemsByLocation - 合う保管場所の在庫だけを返す (#1602)", async () => {
  const row = (id: string, location: string | null, stock = {}) => ({
    id,
    name: id,
    category_id: null,
    storage_location_id: location,
    units: 1,
    content_amount: 1,
    content_unit: "個",
    opened_remaining: null,
    expiry_date: null,
    deleted_at: null,
    item_type: null,
    categories: null,
    storage_locations: location ? { name: location } : null,
    ...stock,
  });
  const itemQuery = {
    select: () => itemQuery,
    is: () => itemQuery,
    order: () => itemQuery,
    range: () =>
      Promise.resolve({
        data: [
          row("牛乳", "冷蔵庫（上段）"),
          row("使い切った卵", "冷蔵庫（上段）", { units: 0 }),
          row("空のソース", "冷蔵庫（上段）", { units: 0, opened_remaining: 0 }),
          row("開封中のみそ", "冷蔵庫（上段）", { units: 0, opened_remaining: 0.5 }),
          row("米", "棚"),
          row("電池", null),
        ],
        error: null,
      }),
  };
  const client = {
    from: (table: string) =>
      table === "items"
        ? itemQuery
        : {
            select: () =>
              Promise.resolve({ data: [{ name: "冷蔵庫（上段）" }, { name: "棚" }], error: null }),
          },
  } as unknown as SupabaseClient;

  const found = await fetchItemsByLocation(client, "冷蔵庫");
  assert.deepStrictEqual(found?.locationNames, ["冷蔵庫（上段）"]);
  assert.deepStrictEqual(
    found?.items.map((item) => item.name),
    ["牛乳", "開封中のみそ"],
  );
  assert.deepStrictEqual(await fetchItemsByLocation(client, "車庫"), {
    locationNames: [],
    items: [],
  });
});
