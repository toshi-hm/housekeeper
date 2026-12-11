import { describe, expect, it } from "bun:test";

import { sumConsumeAmountByItemId } from "./menuStock";

describe("sumConsumeAmountByItemId", () => {
  it("同じ在庫アイテムに紐づく食材の減らす量を合算する", () => {
    const totals = sumConsumeAmountByItemId([
      { item_id: "egg", consume_amount: 2 },
      { item_id: "egg", consume_amount: 1.5 },
      { item_id: "milk", consume_amount: 200 },
    ]);
    expect(totals.get("egg")).toBe(3.5);
    expect(totals.get("milk")).toBe(200);
    expect(totals.size).toBe(2);
  });

  it("紐づけなし・減らす量が未設定や 0 以下の食材は数えない", () => {
    const totals = sumConsumeAmountByItemId([
      { item_id: null, consume_amount: 2 },
      { item_id: "egg", consume_amount: null },
      { item_id: "egg", consume_amount: 0 },
      { item_id: "egg", consume_amount: -1 },
    ]);
    expect(totals.size).toBe(0);
  });

  it("空配列なら空の Map", () => {
    expect(sumConsumeAmountByItemId([]).size).toBe(0);
  });
});
