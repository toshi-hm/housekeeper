import assert from "node:assert/strict";

import { type ExpiringItemRow, selectExpiringItems } from "./expiringSelection.ts";

const row = (overrides: Partial<ExpiringItemRow & { id: string }> = {}) => ({
  id: "item-1",
  item_type: null,
  deleted_at: null,
  categories: { kind: "food" as const },
  ...overrides,
});

Deno.test("selectExpiringItems - 有効な食料品は対象になる", () => {
  assert.deepStrictEqual(
    selectExpiringItems([row()]).map((item) => item.id),
    ["item-1"],
  );
});

Deno.test("selectExpiringItems (#1413) - アーカイブ・削除済みのアイテムは対象外になる", () => {
  assert.strictEqual(selectExpiringItems([row({ deleted_at: "2026-12-01T00:00:00Z" })]).length, 0);
});

Deno.test("selectExpiringItems (#937) - 実効種別が日用品のアイテムは対象外になる", () => {
  assert.strictEqual(selectExpiringItems([row({ categories: { kind: "daily_goods" } })]).length, 0);
  assert.strictEqual(selectExpiringItems([row({ item_type: "daily_goods" })]).length, 0);
  assert.strictEqual(
    selectExpiringItems([row({ item_type: "food", categories: { kind: "daily_goods" } })]).length,
    1,
  );
});
