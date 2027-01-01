import assert from "node:assert/strict";

import { groundMatchedItems } from "./gemini.ts";
import type { GeminiMatchResult, InventoryItem } from "./types.ts";

const milk: InventoryItem = {
  id: "item-1",
  name: "牛乳",
  category_id: null,
  storage_location_id: null,
  units: 2,
  content_amount: 500,
  content_unit: "mL",
  opened_remaining: null,
  expiry_date: "2027-01-02",
  deleted_at: null,
  item_type: null,
  categories: null,
  storage_locations: null,
};

// Gemini に必須なのは id と name だけなので、ほかの項目は届かないことがある。
const answer = (id: string, stockStatus: GeminiMatchResult["stockStatus"]): GeminiMatchResult => ({
  matchedItems: [{ id, name: "牛乳" }] as unknown as GeminiMatchResult["matchedItems"],
  speech: "牛乳があります",
  confidence: "exact",
  stockStatus,
});

Deno.test("groundMatchedItems - 省略された期限や数量を、取得済みの在庫で補う", () => {
  const [item] = groundMatchedItems(answer("item-1", "in_stock"), [milk]).matchedItems;
  assert.strictEqual(item?.expiry_date, "2027-01-02");
  assert.strictEqual(item?.units, 2);
  assert.strictEqual(item?.content_unit, "mL");
});

Deno.test("groundMatchedItems - 在庫にない id は除く", () => {
  assert.deepStrictEqual(
    groundMatchedItems(answer("made-up", "in_stock"), [milk]).matchedItems,
    [],
  );
});

Deno.test("groundMatchedItems - 在庫にない前提の回答はそのまま返す", () => {
  const result = answer("item-9", "recently_consumed");
  assert.strictEqual(groundMatchedItems(result, [milk]), result);
});
