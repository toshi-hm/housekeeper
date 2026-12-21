import { describe, expect, it } from "bun:test";

import type { MenuIngredient } from "@/types/menu";
import type { ShoppingItem } from "@/types/shopping";

import {
  buildDailyMenuShoppingCandidates,
  buildMenuShoppingCandidates,
  buildPeriodMenuShoppingCandidates,
  isDefaultSelectedCandidate,
  MAX_MENU_SHOPPING_UNITS,
  normalizeMenuShoppingUnits,
} from "./menuShopping";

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
  it.each([
    [18, 4, 10, 2],
    [24, 4, 10, 2],
    [24.1, 4, 10, 3],
    [4.01, 4, 10, 1],
    [0.6, 0, 0.2, 3],
    [3 * 0.2, 0, 0.2, 3],
    [1.1, 0.5, 0.2, 3],
    [0.61, 0, 0.2, 4],
  ])(
    "rounds the shortage into packs: required=%p available=%p pack=%p",
    (required, available, pack, expected) => {
      const result = buildMenuShoppingCandidates(
        { ingredients: [ingredient({ item_id: egg.id, consume_amount: required })] },
        { [egg.id]: { ...egg, units: 1, content_amount: pack, opened_remaining: available } },
        [],
      );
      expect(result[0]?.desiredUnits).toBe(expected);
    },
  );

  it.each([undefined, null, 0, -1, NaN, Infinity])(
    "defaults to one for invalid content amount %p",
    (contentAmount) => {
      const result = buildMenuShoppingCandidates(
        { ingredients: [ingredient({ item_id: egg.id, consume_amount: 18 })] },
        { [egg.id]: { ...egg, content_amount: contentAmount } },
        [],
      );
      expect(result[0]?.desiredUnits).toBe(1);
    },
  );

  it("uses consume_amount in stock units even when the displayed ingredient unit differs", () => {
    const result = buildMenuShoppingCandidates(
      {
        ingredients: [
          ingredient({ item_id: milk.id, quantity: 4, unit: "cups", consume_amount: 2400 }),
        ],
      },
      { [milk.id]: milk },
      [],
    );
    expect(result[0]?.desiredUnits).toBe(3);
    // 表示量だけでは在庫単位に換算できないため、自動計算の候補にしない。
    expect(
      buildMenuShoppingCandidates(
        { ingredients: [ingredient({ item_id: milk.id, quantity: 4, unit: "cups" })] },
        { [milk.id]: milk },
        [],
      ),
    ).toEqual([]);
  });
  it("在庫が足りない紐づけ済み食材は在庫アイテム名と item_id で候補にする", () => {
    const result = buildMenuShoppingCandidates(
      {
        ingredients: [ingredient({ id: "i1", name: "たまご", item_id: egg.id, consume_amount: 4 })],
      },
      { [egg.id]: egg },
      [],
    );
    expect(result).toEqual([
      {
        key: "i1",
        name: "卵",
        linkedItemId: egg.id,
        reason: "short",
        desiredUnits: 1,
        alreadyPlanned: false,
      },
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
      {
        key: "i1",
        name: "卵",
        linkedItemId: egg.id,
        reason: "short",
        desiredUnits: 1,
        alreadyPlanned: false,
      },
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
          ingredient({ id: "i1", name: "鮭", item_id: "deleted", consume_amount: 100 }),
          ingredient({ id: "i2", name: "塩", quantity: 100, unit: "g", consume_amount: 100 }),
        ],
      },
      {},
      [],
    );
    expect(result).toEqual([
      {
        key: "i1",
        name: "鮭",
        linkedItemId: null,
        reason: "missing",
        desiredUnits: 1,
        alreadyPlanned: false,
      },
      {
        key: "i2",
        name: "塩",
        linkedItemId: null,
        reason: "unlinked",
        desiredUnits: 1,
        alreadyPlanned: false,
      },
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

describe("buildDailyMenuShoppingCandidates (#1347)", () => {
  const recipe = (name: string, ingredients: MenuIngredient[], cookedAt: string | null = null) => ({
    name,
    ingredients,
    cooked_at: cookedAt,
  });

  it("同じ在庫を複数レシピで使う場合は日単位で合算して不足を判定し、レシピ名を付ける", () => {
    // 卵は 3 個。朝 2 個 + 夜 2 個 = 4 個必要なので、どちらか単独なら足りるが日単位では不足
    const result = buildDailyMenuShoppingCandidates(
      [
        recipe("卵焼き", [
          ingredient({ id: "a1", name: "卵", item_id: egg.id, consume_amount: 2 }),
        ]),
        recipe("親子丼", [
          ingredient({ id: "b1", name: "たまご", item_id: egg.id, consume_amount: 2 }),
        ]),
      ],
      { [egg.id]: egg },
      [],
    );
    expect(result).toEqual([
      {
        key: "a1",
        name: "卵",
        linkedItemId: egg.id,
        reason: "short",
        desiredUnits: 1,
        alreadyPlanned: false,
        recipeNames: ["卵焼き", "親子丼"],
      },
    ]);
  });

  it("「作った」記録のあるレシピの食材は数えない", () => {
    const result = buildDailyMenuShoppingCandidates(
      [
        recipe(
          "卵焼き",
          [
            ingredient({ id: "a1", name: "卵", item_id: egg.id, consume_amount: 2 }),
            ingredient({ id: "a2", name: "砂糖" }),
          ],
          "2026-12-08T00:00:00Z",
        ),
        recipe("親子丼", [
          ingredient({ id: "b1", name: "卵", item_id: egg.id, consume_amount: 2 }),
        ]),
      ],
      { [egg.id]: egg },
      [],
    );
    expect(result).toEqual([]);
  });

  it("同じ名前の未紐づけ食材は 1 件にまとめ、使うレシピ名を重複なく並べる", () => {
    const result = buildDailyMenuShoppingCandidates(
      [
        recipe("味噌汁", [ingredient({ id: "a1", name: "ねぎ" })]),
        recipe("冷奴", [
          ingredient({ id: "b1", name: " ネギ " }),
          ingredient({ id: "b2", name: "ねぎ" }),
        ]),
        recipe("鍋", [ingredient({ id: "c1", name: "ねぎ" })]),
      ],
      {},
      [planned({ name: "ねぎ" })],
    );
    expect(result).toEqual([
      {
        key: "a1",
        name: "ねぎ",
        linkedItemId: null,
        reason: "unlinked",
        desiredUnits: 1,
        alreadyPlanned: true,
        recipeNames: ["味噌汁", "冷奴", "鍋"],
      },
      {
        key: "b1",
        name: " ネギ ",
        linkedItemId: null,
        reason: "unlinked",
        desiredUnits: 1,
        alreadyPlanned: false,
        recipeNames: ["冷奴"],
      },
    ]);
  });

  it("削除済み在庫と、集計在庫に対する不足を候補にする", () => {
    const result = buildDailyMenuShoppingCandidates(
      [
        recipe("鮭の塩焼き", [
          ingredient({ id: "a1", name: "鮭", item_id: "item-gone", consume_amount: 1 }),
        ]),
        recipe("ミルクティー", [
          // 牛乳は開封中 300ml のみ（units 1）。400ml 必要なので不足
          ingredient({ id: "b1", name: "牛乳", item_id: milk.id, consume_amount: 400 }),
        ]),
      ],
      { [milk.id]: milk },
      [],
    );
    expect(result.map((c) => [c.key, c.reason, c.recipeNames])).toEqual([
      ["a1", "missing", ["鮭の塩焼き"]],
      ["b1", "short", ["ミルクティー"]],
    ]);
  });

  it("同じ名前で先に削除済みが出ても、不足の候補があれば在庫に紐づけて残す (#1368)", () => {
    const result = buildDailyMenuShoppingCandidates(
      [
        recipe("古い卵焼き", [
          ingredient({ id: "a1", name: "卵", item_id: "item-gone", consume_amount: 1 }),
        ]),
        recipe("親子丼", [
          ingredient({ id: "b1", name: "卵", item_id: egg.id, consume_amount: 5 }),
        ]),
      ],
      { [egg.id]: egg },
      [],
    );
    expect(result).toEqual([
      {
        key: "b1",
        name: "卵",
        linkedItemId: egg.id,
        reason: "short",
        desiredUnits: 2,
        alreadyPlanned: false,
        recipeNames: ["古い卵焼き", "親子丼"],
      },
    ]);
  });

  it("同じ名前で先に不足が出ていれば、後の削除済みで上書きしない (#1368)", () => {
    const result = buildDailyMenuShoppingCandidates(
      [
        recipe("親子丼", [
          ingredient({ id: "b1", name: "卵", item_id: egg.id, consume_amount: 5 }),
        ]),
        recipe("古い卵焼き", [
          ingredient({ id: "a1", name: "卵", item_id: "item-gone", consume_amount: 1 }),
        ]),
      ],
      { [egg.id]: egg },
      [],
    );
    expect(result.map((c) => [c.key, c.reason, c.linkedItemId])).toEqual([["b1", "short", egg.id]]);
  });

  it("FEFO ロット 1 件では足りなくても、集計在庫（全ロットの合計）で足りれば不足にしない (#1358)", () => {
    // 卵はロット A（残り 2 個）+ ロット B（10 個）= 集計 12 個。朝 2 個 + 夜 2 個 = 4 個。
    // 「作った」はレシピごとに FEFO ロットを取り直すので、朝で A を使い切っても夜は B から減らせる
    const eggs = { ...egg, units: 12 };
    const result = buildDailyMenuShoppingCandidates(
      [
        recipe("卵焼き", [
          ingredient({ id: "a1", name: "卵", item_id: egg.id, consume_amount: 2 }),
        ]),
        recipe("親子丼", [
          ingredient({ id: "b1", name: "卵", item_id: egg.id, consume_amount: 2 }),
        ]),
      ],
      { [egg.id]: eggs },
      [],
    );
    expect(result).toEqual([]);
  });

  it("同じ名前で先に未紐づけが出ても、不足の候補があればそちらを残す", () => {
    const result = buildDailyMenuShoppingCandidates(
      [
        recipe("パンケーキ", [ingredient({ id: "a1", name: "牛乳" })]),
        recipe("グラタン", [
          ingredient({ id: "b1", name: "牛乳", item_id: milk.id, consume_amount: 2000 }),
        ]),
      ],
      { [milk.id]: milk },
      [planned({ name: "牛乳", linked_item_id: null })],
    );
    expect(result).toEqual([
      {
        key: "b1",
        name: "牛乳",
        linkedItemId: milk.id,
        reason: "short",
        desiredUnits: 2,
        alreadyPlanned: true,
        recipeNames: ["パンケーキ", "グラタン"],
      },
    ]);
    expect(isDefaultSelectedCandidate(result[0]!)).toBe(false);
  });

  it("同じ名前で先に未紐づけが出て、不足の候補が未追加なら既定で選ぶ", () => {
    const result = buildDailyMenuShoppingCandidates(
      [
        recipe("パンケーキ", [ingredient({ id: "a1", name: "牛乳" })]),
        recipe("グラタン", [
          ingredient({ id: "b1", name: "牛乳", item_id: milk.id, consume_amount: 2000 }),
        ]),
      ],
      { [milk.id]: milk },
      [],
    );
    expect(result.map((c) => [c.key, c.reason, c.linkedItemId])).toEqual([
      ["b1", "short", milk.id],
    ]);
    expect(isDefaultSelectedCandidate(result[0]!)).toBe(true);
  });

  it("レシピが無ければ空", () => {
    expect(buildDailyMenuShoppingCandidates([], {}, [])).toEqual([]);
  });
});

describe("buildPeriodMenuShoppingCandidates (#1350)", () => {
  it("aggregates breakfast, lunch and dinner over seven days and subtracts partial stock once", () => {
    // 21 食 × 2 個 = 42 個必要、開封済み 4 個、10 個入りなので 4 パック。
    const recipes = Array.from({ length: 7 }, (_, day) =>
      ["breakfast", "lunch", "dinner"].map((slot) => ({
        planned_date: `2026-12-${15 + day}`,
        name: slot,
        cooked_at: null,
        ingredients: [ingredient({ id: `${day}-${slot}`, item_id: egg.id, consume_amount: 2 })],
      })),
    ).flat();
    const result = buildPeriodMenuShoppingCandidates(
      recipes,
      { [egg.id]: { ...egg, units: 1, content_amount: 10, opened_remaining: 4 } },
      [],
      (date) => date,
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.desiredUnits).toBe(4);
    expect(result[0]?.recipeNames).toHaveLength(21);
  });

  const recipe = (
    plannedDate: string,
    name: string,
    ingredients: MenuIngredient[],
    cookedAt: string | null = null,
  ) => ({ planned_date: plannedDate, name, ingredients, cooked_at: cookedAt });
  const formatDate = (dateKey: string) => dateKey.slice(5).replace("-", "/");

  it("日をまたいで同じ在庫を使う場合も合算して不足を判定し、レシピ名に日付を付ける", () => {
    // 卵は 3 個。12/15 に 2 個、12/17 に 2 個で、各日では足りるが期間では不足
    const result = buildPeriodMenuShoppingCandidates(
      [
        recipe("2026-12-15", "卵焼き", [
          ingredient({ id: "a1", name: "卵", item_id: egg.id, consume_amount: 2 }),
        ]),
        recipe("2026-12-17", "親子丼", [
          ingredient({ id: "b1", name: "卵", item_id: egg.id, consume_amount: 2 }),
        ]),
      ],
      { [egg.id]: egg },
      [],
      formatDate,
    );
    expect(result).toEqual([
      {
        key: "a1",
        name: "卵",
        linkedItemId: egg.id,
        reason: "short",
        desiredUnits: 1,
        alreadyPlanned: false,
        recipeNames: ["12/15 卵焼き", "12/17 親子丼"],
      },
    ]);
  });

  it("「作った」記録のあるレシピは期間の合算から除く", () => {
    const result = buildPeriodMenuShoppingCandidates(
      [
        recipe(
          "2026-12-15",
          "卵焼き",
          [ingredient({ id: "a1", name: "卵", item_id: egg.id, consume_amount: 2 })],
          "2026-12-15T00:00:00Z",
        ),
        recipe("2026-12-17", "親子丼", [
          ingredient({ id: "b1", name: "卵", item_id: egg.id, consume_amount: 2 }),
        ]),
      ],
      { [egg.id]: egg },
      [],
      formatDate,
    );
    expect(result).toEqual([]);
  });

  it("同じ名前のレシピが別の日にあれば日付ごとに並べる", () => {
    const result = buildPeriodMenuShoppingCandidates(
      [
        recipe("2026-12-15", "サラダ", [ingredient({ id: "a1", name: "レタス" })]),
        recipe("2026-12-16", "サラダ", [ingredient({ id: "b1", name: "レタス" })]),
      ],
      {},
      [],
      formatDate,
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.recipeNames).toEqual(["12/15 サラダ", "12/16 サラダ"]);
  });
});

describe("isDefaultSelectedCandidate", () => {
  it("不足・削除済みで未追加のものだけ既定で選ぶ", () => {
    const base = {
      key: "k",
      name: "n",
      linkedItemId: null,
      alreadyPlanned: false,
      desiredUnits: 1,
    };
    expect(isDefaultSelectedCandidate({ ...base, reason: "short" })).toBe(true);
    expect(isDefaultSelectedCandidate({ ...base, reason: "missing" })).toBe(true);
    expect(isDefaultSelectedCandidate({ ...base, reason: "unlinked" })).toBe(false);
    expect(
      isDefaultSelectedCandidate({
        ...base,
        reason: "short",
        desiredUnits: 1,
        alreadyPlanned: true,
      }),
    ).toBe(false);
  });
});

describe("normalizeMenuShoppingUnits", () => {
  it.each([NaN, Infinity, -Infinity, 0, -1])("guards invalid quantities %p", (value) => {
    expect(normalizeMenuShoppingUnits(value)).toBe(1);
  });
  it("rounds up and caps values at the database integer limit", () => {
    expect(normalizeMenuShoppingUnits(1.2)).toBe(2);
    expect(normalizeMenuShoppingUnits(Number.MAX_VALUE)).toBe(MAX_MENU_SHOPPING_UNITS);
  });
});
