import { describe, expect, it } from "bun:test";

import type { MenuIngredient } from "@/types/menu";
import type { ShoppingItem } from "@/types/shopping";

import { buildMenuShoppingCandidates, isDefaultSelectedCandidate } from "./menuShopping";

const ingredient = (overrides: Partial<MenuIngredient>): MenuIngredient => ({
  id: "ing",
  recipe_id: "recipe",
  position: 0,
  name: "食材",
  quantity: null,
  unit: null,
  item_id: null,
  consume_amount: null,
  ...overrides,
});

const egg = { id: "item-egg", name: "卵", units: 3, content_amount: 1, opened_remaining: null };
const milk = {
  id: "item-milk",
  name: "牛乳",
  units: 1,
  content_amount: 1000,
  opened_remaining: 300,
};

const planned = (overrides: Partial<ShoppingItem>): ShoppingItem => ({
  id: "shop",
  user_id: "user",
  name: "x",
  desired_units: 1,
  note: null,
  linked_item_id: null,
  auto_added: false,
  status: "planned",
  purchased_at: null,
  created_item_id: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  ...overrides,
});

describe("buildMenuShoppingCandidates", () => {
  it("在庫が足りない紐づけ済み食材は在庫アイテム名と item_id で候補にする", () => {
    const result = buildMenuShoppingCandidates(
      {
        ingredients: [ingredient({ id: "i1", name: "たまご", item_id: egg.id, consume_amount: 4 })],
      },
      { [egg.id]: egg },
      [],
    );
    expect(result).toEqual([
      { key: "i1", name: "卵", linkedItemId: egg.id, reason: "short", alreadyPlanned: false },
    ]);
  });

  it("FEFO ロットを渡すと、集計在庫ではなくそのロットの残量で不足を判定する (#1346)", () => {
    // 卵は合計 3 個あるが、FEFO ロットには 1 個しかない。2 個必要
    const recipe = {
      ingredients: [ingredient({ id: "i1", name: "たまご", item_id: egg.id, consume_amount: 2 })],
    };
    expect(buildMenuShoppingCandidates(recipe, { [egg.id]: egg }, [])).toEqual([]);
    expect(
      buildMenuShoppingCandidates(recipe, { [egg.id]: egg }, [], {
        [egg.id]: { units: 1, opened_remaining: null },
      }),
    ).toEqual([
      { key: "i1", name: "卵", linkedItemId: egg.id, reason: "short", alreadyPlanned: false },
    ]);
  });

  it("同じ在庫を使う食材の合計で不足を判定し、候補は 1 件にまとめる", () => {
    const result = buildMenuShoppingCandidates(
      {
        ingredients: [
          ingredient({ id: "i1", item_id: egg.id, consume_amount: 2 }),
          ingredient({ id: "i2", item_id: egg.id, consume_amount: 2 }),
        ],
      },
      { [egg.id]: egg },
      [],
    );
    expect(result.map((c) => c.key)).toEqual(["i1"]);
    expect(result[0]?.reason).toBe("short");
  });

  it("在庫が足りる・減らす量が未設定の紐づけ済み食材は候補にしない", () => {
    const result = buildMenuShoppingCandidates(
      {
        ingredients: [
          ingredient({ id: "i1", item_id: egg.id, consume_amount: 3 }),
          ingredient({ id: "i2", item_id: milk.id, consume_amount: null }),
        ],
      },
      { [egg.id]: egg, [milk.id]: milk },
      [],
    );
    expect(result).toEqual([]);
  });

  it("開封済みの残量も含めて判定する", () => {
    const result = buildMenuShoppingCandidates(
      { ingredients: [ingredient({ id: "i1", item_id: milk.id, consume_amount: 400 })] },
      { [milk.id]: milk },
      [],
    );
    expect(result[0]?.reason).toBe("short");
  });

  it("紐づけた在庫が削除済みなら食材名で missing、未紐づけは unlinked", () => {
    const result = buildMenuShoppingCandidates(
      {
        ingredients: [
          ingredient({ id: "i1", name: "鮭", item_id: "deleted", consume_amount: 1 }),
          ingredient({ id: "i2", name: "塩" }),
        ],
      },
      {},
      [],
    );
    expect(result).toEqual([
      { key: "i1", name: "鮭", linkedItemId: null, reason: "missing", alreadyPlanned: false },
      { key: "i2", name: "塩", linkedItemId: null, reason: "unlinked", alreadyPlanned: false },
    ]);
  });

  it("同じ名前（空白・大文字小文字を無視）の候補は 1 件にまとめ、空の名前は除く", () => {
    const result = buildMenuShoppingCandidates(
      {
        ingredients: [
          ingredient({ id: "i1", name: "Salt" }),
          ingredient({ id: "i2", name: " salt " }),
          ingredient({ id: "i3", name: "  " }),
        ],
      },
      {},
      [],
    );
    expect(result.map((c) => c.key)).toEqual(["i1"]);
  });

  it("買い物リストに同名または同じ在庫の行があれば alreadyPlanned", () => {
    const result = buildMenuShoppingCandidates(
      {
        ingredients: [
          ingredient({ id: "i1", item_id: egg.id, consume_amount: 5 }),
          ingredient({ id: "i2", name: "塩" }),
          ingredient({ id: "i3", name: "胡椒" }),
        ],
      },
      { [egg.id]: egg },
      [
        planned({ name: "たまご（10個）", linked_item_id: egg.id }),
        planned({ name: "しお " }),
        planned({ name: "塩" }),
      ],
    );
    expect(result.map((c) => [c.key, c.alreadyPlanned])).toEqual([
      ["i1", true],
      ["i2", true],
      ["i3", false],
    ]);
  });
});

describe("isDefaultSelectedCandidate", () => {
  it("不足・削除済みで未追加のものだけ既定で選ぶ", () => {
    const base = { key: "k", name: "n", linkedItemId: null, alreadyPlanned: false };
    expect(isDefaultSelectedCandidate({ ...base, reason: "short" })).toBe(true);
    expect(isDefaultSelectedCandidate({ ...base, reason: "missing" })).toBe(true);
    expect(isDefaultSelectedCandidate({ ...base, reason: "unlinked" })).toBe(false);
    expect(isDefaultSelectedCandidate({ ...base, reason: "short", alreadyPlanned: true })).toBe(
      false,
    );
  });
});
