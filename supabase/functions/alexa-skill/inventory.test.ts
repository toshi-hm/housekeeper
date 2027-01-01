import assert from "node:assert/strict";

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

import { fetchRecentlyConsumedItems } from "./inventory.ts";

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
