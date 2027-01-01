import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import type { Item } from "@/types/item";
import type { MenuRecipe } from "@/types/menu";

interface SupabaseResponse {
  data: unknown;
  error: unknown;
}

let callLog: Array<{ table: string; method: string; args: unknown[] }> = [];
const responseQueues: Record<string, SupabaseResponse[]> = {};
const defaultResponse: SupabaseResponse = { data: [], error: null };

const makeBuilder = (table: string, response: SupabaseResponse) => {
  const builder: Record<string, unknown> = {};
  const chainMethod =
    (method: string) =>
    (...args: unknown[]) => {
      callLog.push({ table, method, args });
      return builder;
    };

  Object.assign(builder, {
    select: chainMethod("select"),
    eq: chainMethod("eq"),
    gte: chainMethod("gte"),
    lte: chainMethod("lte"),
    is: chainMethod("is"),
    in: chainMethod("in"),
    order: chainMethod("order"),
    update: chainMethod("update"),
    delete: chainMethod("delete"),
    then: (resolve: (v: SupabaseResponse) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(response).then(resolve, reject),
  });
  return builder;
};

const fromMock = mock((table: string) => {
  const queue = responseQueues[table];
  const response = queue && queue.length > 0 ? queue.shift()! : defaultResponse;
  return makeBuilder(table, response);
});

let rpcResponse: SupabaseResponse = { data: null, error: null };
const rpcMock = mock((fn: string, args: unknown) => {
  callLog.push({ table: `rpc:${fn}`, method: "rpc", args: [args] });
  return Promise.resolve(rpcResponse);
});

// 他のテストファイルが @/lib/requireOnline を no-op に差し替えたまま残すことがある
// （bun の mock.module はファイルをまたいで残る）ため、このファイル用に制御できる実装を置く。
let isOnline = true;
class TestOfflineError extends Error {
  readonly isOffline = true;
  constructor() {
    super("You are offline");
  }
}
mock.module("@/lib/requireOnline", () => ({
  OfflineError: TestOfflineError,
  ConcurrentUpdateError: class ConcurrentUpdateError extends Error {},
  FloorPlanConflictError: class FloorPlanConflictError extends Error {},
  requireOnline: () => {
    if (!isOnline) throw new TestOfflineError();
  },
}));

const storageRemoveMock = mock((paths: string[]) =>
  Promise.resolve({ data: paths.map((name) => ({ name })), error: null }),
);
const storageFromMock = mock((bucket: string) => {
  callLog.push({ table: `storage:${bucket}`, method: "from", args: [] });
  return { remove: storageRemoveMock };
});

mock.module("@/lib/supabase", () => ({
  supabase: { from: fromMock, rpc: rpcMock, storage: { from: storageFromMock } },
}));

const {
  cookMenuRecipe,
  createAddMenuShoppingItems,
  createUndoCookMenuRecipe,
  deleteMenuRecipe,
  fetchMenuDay,
  fetchMenuImportExistingRecipes,
  fetchMenuRange,
  findMissingLinkedIngredientIds,
  importMenuPlan,
  invalidateAfterMenuImport,
  MenuCookConflictError,
  menuDayQueryKey,
  menuFefoLotsQueryKey,
  menuRangeQueryKey,
  toExecutableRecipe,
  toMenuDay,
  updateMenuIngredient,
} = await import("@/hooks/useMenus");

const setOnline = (online: boolean) => {
  isOnline = online;
};

beforeEach(() => {
  callLog = [];
  for (const key of Object.keys(responseQueues)) delete responseQueues[key];
  rpcResponse = { data: null, error: null };
  storageRemoveMock.mockClear();
  storageFromMock.mockClear();
  setOnline(true);
});

// requireOnline のモックはファイルをまたいで残るため、オフラインのまま次のファイルへ漏らさない
afterEach(() => {
  setOnline(true);
});

const recipeRow = (overrides: Record<string, unknown> = {}) => ({
  id: "r1",
  planned_date: "2026-12-09",
  meal_slot: "dinner",
  position: 0,
  name: "鮭の塩焼き",
  description: null,
  servings: "2.00",
  steps: ["焼く", 3],
  source: "Muse",
  cooked_at: null,
  image_path: null,
  created_at: "2026-12-08T00:00:00Z",
  menu_recipe_ingredients: [
    {
      id: "i2",
      recipe_id: "r1",
      position: 1,
      name: "塩",
      quantity: null,
      unit: "少々",
      item_id: null,
      consume_amount: null,
    },
    {
      id: "i1",
      recipe_id: "r1",
      position: 0,
      name: "鮭",
      quantity: 2,
      unit: "切れ",
      item_id: "item-1",
      consume_amount: "2.00",
    },
  ],
  ...overrides,
});

const menuRecipe = (overrides: Partial<MenuRecipe> = {}): MenuRecipe => ({
  id: "r1",
  planned_date: "2026-12-09",
  meal_slot: "dinner",
  position: 0,
  name: "鮭の塩焼き",
  description: null,
  servings: 2,
  steps: [],
  source: null,
  cooked_at: null,
  image_path: null,
  ingredients: [],
  ...overrides,
});

const item = (overrides: Partial<Item> = {}): Item =>
  ({
    id: "item-1",
    name: "鮭",
    units: 1,
    content_amount: 1,
    content_unit: "切れ",
    opened_remaining: null,
    ...overrides,
  }) as Item;

describe("menuDayQueryKey", () => {
  test('["menus", date] を返す', () => {
    expect(menuDayQueryKey("2026-12-09")).toEqual(["menus", "2026-12-09"]);
  });
});

describe("toMenuDay", () => {
  test("枠ごとに振り分け、食材を position 順に並べ、数値と手順を整える", () => {
    const day = toMenuDay([
      recipeRow(),
      recipeRow({ id: "r2", meal_slot: "breakfast", menu_recipe_ingredients: null }),
      recipeRow({ id: "r3", meal_slot: "snack" }),
    ]);

    expect(day.breakfast.map((r) => r.id)).toEqual(["r2"]);
    expect(day.lunch).toEqual([]);
    expect(day.dinner).toHaveLength(1);
    const dinner = day.dinner[0]!;
    expect(dinner.servings).toBe(2);
    expect(dinner.steps).toEqual(["焼く"]);
    expect(dinner.ingredients.map((i) => i.id)).toEqual(["i1", "i2"]);
    expect(dinner.ingredients[0]?.consume_amount).toBe(2);
    expect(day.breakfast[0]?.ingredients).toEqual([]);
  });

  test("同じ枠のレシピは position 順", () => {
    const day = toMenuDay([
      recipeRow({ id: "b", position: 1 }),
      recipeRow({ id: "a", position: 0 }),
    ]);
    expect(day.dinner.map((r) => r.id)).toEqual(["a", "b"]);
  });
});

describe("fetchMenuDay", () => {
  test("planned_date で絞り、食材を埋め込んで取得する", async () => {
    responseQueues.menu_recipes = [{ data: [recipeRow()], error: null }];

    const day = await fetchMenuDay("2026-12-09");

    expect(day.dinner[0]?.name).toBe("鮭の塩焼き");
    const select = callLog.find((c) => c.method === "select");
    expect(String(select?.args[0])).toContain("menu_recipe_ingredients(");
    expect(callLog).toContainEqual({
      table: "menu_recipes",
      method: "eq",
      args: ["planned_date", "2026-12-09"],
    });
  });

  test("エラーなら throw", async () => {
    responseQueues.menu_recipes = [{ data: null, error: { message: "boom" } }];
    await expect(fetchMenuDay("2026-12-09")).rejects.toThrow("boom");
  });
});

describe("menuRangeQueryKey (#1350)", () => {
  test('["menus", "range", from, to] を返す（MENUS_KEY の invalidate で取り直す）', () => {
    expect(menuRangeQueryKey("2026-12-15", "2026-12-21")).toEqual([
      "menus",
      "range",
      "2026-12-15",
      "2026-12-21",
    ]);
  });
});

describe("fetchMenuRange (#1350)", () => {
  test("期間で絞り、日付 → 朝・昼・夜 → 並び順で 1 列に並べる", async () => {
    responseQueues.menu_recipes = [
      {
        data: [
          recipeRow({ id: "d2-dinner", planned_date: "2026-12-16", meal_slot: "dinner" }),
          recipeRow({ id: "d1-dinner", planned_date: "2026-12-15", meal_slot: "dinner" }),
          recipeRow({ id: "d1-breakfast", planned_date: "2026-12-15", meal_slot: "breakfast" }),
          recipeRow({ id: "unknown-slot", planned_date: "2026-12-15", meal_slot: "snack" }),
        ],
        error: null,
      },
    ];

    const recipes = await fetchMenuRange("2026-12-15", "2026-12-21");

    expect(recipes.map((r) => r.id)).toEqual(["d1-breakfast", "d1-dinner", "d2-dinner"]);
    expect(recipes[0]?.ingredients.map((i) => i.id)).toEqual(["i1", "i2"]);
    expect(callLog).toContainEqual({
      table: "menu_recipes",
      method: "gte",
      args: ["planned_date", "2026-12-15"],
    });
    expect(callLog).toContainEqual({
      table: "menu_recipes",
      method: "lte",
      args: ["planned_date", "2026-12-21"],
    });
  });

  test("エラーなら throw", async () => {
    responseQueues.menu_recipes = [{ data: null, error: { message: "boom" } }];
    await expect(fetchMenuRange("2026-12-15", "2026-12-21")).rejects.toThrow("boom");
  });
});

describe("menuFefoLotsQueryKey (#1353)", () => {
  test("ロットのキーを接頭辞にする（作った・取り消し後の invalidate で取り直すため）", () => {
    expect(menuFefoLotsQueryKey(["a", "b"])).toEqual(["item-lots", "menu-recipe-fefo", ["a", "b"]]);
  });
});

describe("fetchMenuImportExistingRecipes (#1354)", () => {
  test("取り込む日付のレシピの枠・作った記録・写真の有無を取得する", async () => {
    const rows = [
      {
        planned_date: "2026-12-10",
        meal_slot: "dinner",
        cooked_at: "2026-12-10T10:00:00Z",
        image_path: null,
      },
    ];
    responseQueues.menu_recipes = [{ data: rows, error: null }];

    expect(await fetchMenuImportExistingRecipes(["2026-12-09", "2026-12-10"])).toEqual(rows);
    expect(callLog).toContainEqual({
      table: "menu_recipes",
      method: "select",
      args: ["planned_date, meal_slot, cooked_at, image_path"],
    });
    expect(callLog).toContainEqual({
      table: "menu_recipes",
      method: "in",
      args: ["planned_date", ["2026-12-09", "2026-12-10"]],
    });
  });

  test("日付が無ければ問い合わせない", async () => {
    expect(await fetchMenuImportExistingRecipes([])).toEqual([]);
    expect(callLog).toEqual([]);
  });

  test("エラーなら throw", async () => {
    responseQueues.menu_recipes = [{ data: null, error: { message: "boom" } }];
    await expect(fetchMenuImportExistingRecipes(["2026-12-10"])).rejects.toThrow("boom");
  });
});

describe("deleteMenuRecipe", () => {
  test("id で削除する（画像なしなら Storage は触らない）", async () => {
    await deleteMenuRecipe("r1");
    expect(callLog).toEqual([
      { table: "menu_recipes", method: "delete", args: [] },
      { table: "menu_recipes", method: "eq", args: ["id", "r1"] },
      { table: "menu_recipes", method: "select", args: ["image_path"] },
    ]);
    expect(storageRemoveMock).not.toHaveBeenCalled();
  });

  test("画像があれば行の削除後に menu-images から消す", async () => {
    responseQueues.menu_recipes = [{ data: [{ image_path: "hh-1/r1.webp" }], error: null }];
    await deleteMenuRecipe("r1");
    expect(storageFromMock).toHaveBeenCalledWith("menu-images");
    expect(storageRemoveMock).toHaveBeenCalledWith(["hh-1/r1.webp"]);
  });

  test("行の削除に失敗したら画像は消さずに throw", async () => {
    responseQueues.menu_recipes = [{ data: null, error: { message: "boom" } }];
    await expect(deleteMenuRecipe("r1")).rejects.toThrow("boom");
    expect(storageRemoveMock).not.toHaveBeenCalled();
  });

  test("オフラインなら何もせず throw", async () => {
    setOnline(false);
    await expect(deleteMenuRecipe("r1")).rejects.toThrow("You are offline");
    expect(callLog).toEqual([]);
  });
});

describe("updateMenuIngredient", () => {
  test("指定した項目だけ更新する（null は消す）", async () => {
    await updateMenuIngredient({ id: "i1", quantity: 3, item_id: null });
    const update = callLog.find((c) => c.method === "update");
    expect(update?.args[0]).toEqual({ quantity: 3, item_id: null });
    expect(callLog).toContainEqual({
      table: "menu_recipe_ingredients",
      method: "eq",
      args: ["id", "i1"],
    });
  });

  test("更新項目が無ければ問い合わせない", async () => {
    await updateMenuIngredient({ id: "i1" });
    expect(callLog).toEqual([]);
  });
});

describe("toExecutableRecipe", () => {
  test("item_id と consume_amount がある食材だけを executeRecipe の形にする", () => {
    const recipe = menuRecipe({
      ingredients: [
        {
          id: "i1",
          recipe_id: "r1",
          position: 0,
          name: "鮭",
          quantity: 2,
          unit: "切れ",
          item_id: "item-1",
          consume_amount: 2,
        },
        {
          id: "i2",
          recipe_id: "r1",
          position: 1,
          name: "塩",
          quantity: null,
          unit: null,
          item_id: "item-2",
          consume_amount: null,
        },
        {
          id: "i3",
          recipe_id: "r1",
          position: 2,
          name: "水",
          quantity: 100,
          unit: "mL",
          item_id: null,
          consume_amount: 100,
        },
      ],
    });

    expect(toExecutableRecipe(recipe).items).toEqual([
      { id: "i1", recipe_id: "r1", item_id: "item-1", amount: 2, created_at: "" },
    ]);
  });

  test("itemsById を渡すと紐づけ先が見つからない食材を除く (#1334)", () => {
    const recipe = menuRecipe({
      ingredients: [
        {
          id: "i1",
          recipe_id: "r1",
          position: 0,
          name: "鮭",
          quantity: 2,
          unit: "切れ",
          item_id: "item-1",
          consume_amount: 2,
        },
        {
          id: "i2",
          recipe_id: "r1",
          position: 1,
          name: "卵",
          quantity: 1,
          unit: "個",
          item_id: "deleted-item",
          consume_amount: 1,
        },
      ],
    });

    expect(toExecutableRecipe(recipe, { "item-1": item() }).items).toEqual([
      { id: "i1", recipe_id: "r1", item_id: "item-1", amount: 2, created_at: "" },
    ]);
    expect(findMissingLinkedIngredientIds(recipe, { "item-1": item() })).toEqual(["i2"]);
  });
});

describe("cookMenuRecipe", () => {
  // cooked_at の条件付き更新が 1 行に当たった（ほかの端末と競合していない）状態を既定にする
  beforeEach(() => {
    responseQueues.menu_recipes = [{ data: [{ id: "r1" }], error: null }];
  });

  test("紐づいた食材が無ければ在庫は減らさず cooked_at だけ記録する", async () => {
    const result = await cookMenuRecipe({ recipe: menuRecipe(), itemsById: {} });

    expect(result.status).toBe("executed");
    expect(result.consumedItemIds).toEqual([]);
    const update = callLog.find((c) => c.table === "menu_recipes" && c.method === "update");
    const patch = update?.args[0] as { cooked_at?: unknown } | undefined;
    expect(typeof patch?.cooked_at).toBe("string");
    expect(callLog).toContainEqual({ table: "menu_recipes", method: "eq", args: ["id", "r1"] });
  });

  const shortRecipe = menuRecipe({
    ingredients: [
      {
        id: "i1",
        recipe_id: "r1",
        position: 0,
        name: "鮭",
        quantity: 5,
        unit: "切れ",
        item_id: "item-1",
        consume_amount: 5,
      },
    ],
  });

  test("在庫不足で force なしなら blocked を返し、cooked_at は更新しない", async () => {
    const result = await cookMenuRecipe({
      recipe: shortRecipe,
      itemsById: { "item-1": item() },
    });

    expect(result.status).toBe("blocked");
    expect(result.shortages).toEqual([
      {
        item_id: "item-1",
        item_name: "鮭",
        required: 5,
        available: 1,
        unit: "切れ",
        content_amount: expect.any(Number),
      },
    ]);
    expect(callLog.some((c) => c.table === "menu_recipes")).toBe(false);
  });

  test("force なら不足分はスキップして executed、cooked_at を記録する", async () => {
    const result = await cookMenuRecipe({
      recipe: shortRecipe,
      itemsById: { "item-1": item() },
      force: true,
    });

    expect(result.status).toBe("executed");
    expect(result.skippedItemIds).toEqual(["item-1"]);
    expect(callLog.some((c) => c.table === "menu_recipes" && c.method === "update")).toBe(true);
  });

  test("画面の cooked_at のままのときだけ、在庫を減らす前に記録する (#1463)", async () => {
    await cookMenuRecipe({
      recipe: menuRecipe({ ...shortRecipe, cooked_at: "2026-12-07T10:00:00Z" }),
      itemsById: { "item-1": item({ units: 10 }) },
    });
    expect(callLog).toContainEqual({
      table: "menu_recipes",
      method: "eq",
      args: ["cooked_at", "2026-12-07T10:00:00Z"],
    });
    const recorded = callLog.findIndex((c) => c.table === "menu_recipes");
    const consumed = callLog.findIndex((c) => c.table === "items");
    expect(consumed === -1 || recorded < consumed).toBe(true);
  });

  test("ほかの端末が先に記録していたら、在庫を減らさず現在の記録を伝える (#1463)", async () => {
    responseQueues.menu_recipes = [
      { data: [], error: null },
      { data: [{ cooked_at: "2026-12-24T09:00:00Z" }], error: null },
    ];
    const error = await cookMenuRecipe({
      recipe: shortRecipe,
      itemsById: { "item-1": item({ units: 10 }) },
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MenuCookConflictError);
    expect((error as InstanceType<typeof MenuCookConflictError>).cookedAt).toBe(
      "2026-12-24T09:00:00Z",
    );
    expect(callLog.some((c) => c.method === "update" && c.table !== "menu_recipes")).toBe(false);
  });

  test("cooked_at を記録できなければ、在庫を減らさず throw する (#1463)", async () => {
    responseQueues.menu_recipes = [{ data: null, error: { message: "denied" } }];
    await expect(cookMenuRecipe({ recipe: menuRecipe(), itemsById: {} })).rejects.toThrow("denied");
  });

  test("紐づいているが consume_amount が無い食材は unconsumedIngredientIds に入る", async () => {
    const result = await cookMenuRecipe({
      recipe: menuRecipe({
        ingredients: [
          {
            id: "i9",
            recipe_id: "r1",
            position: 0,
            name: "塩",
            quantity: null,
            unit: null,
            item_id: "item-9",
            consume_amount: null,
          },
        ],
      }),
      itemsById: { "item-9": item({ id: "item-9", name: "塩" }) },
    });
    expect(result.unconsumedIngredientIds).toEqual(["i9"]);
    expect(result.missingItemIngredientIds).toEqual([]);
  });

  test("紐づけ先の在庫が削除済みなら不足扱いせず missingItemIngredientIds に入れて記録する (#1334)", async () => {
    const result = await cookMenuRecipe({
      recipe: menuRecipe({
        ingredients: [
          {
            id: "i1",
            recipe_id: "r1",
            position: 0,
            name: "鮭",
            quantity: 2,
            unit: "切れ",
            item_id: "deleted-item",
            consume_amount: 2,
          },
          {
            id: "i2",
            recipe_id: "r1",
            position: 1,
            name: "塩",
            quantity: null,
            unit: null,
            item_id: "deleted-item-2",
            consume_amount: null,
          },
        ],
      }),
      itemsById: {},
    });
    expect(result.status).toBe("executed");
    expect(result.shortages).toEqual([]);
    expect(result.missingItemIngredientIds).toEqual(["i1", "i2"]);
    expect(result.unconsumedIngredientIds).toEqual([]);
    expect(callLog.some((c) => c.table === "menu_recipes" && c.method === "update")).toBe(true);
  });

  test("消費対象があったのに全件失敗したら、cooked_at を元の値に戻す", async () => {
    // 在庫は足りるが消費処理（items の更新）がモックでは失敗する
    const result = await cookMenuRecipe({
      recipe: shortRecipe,
      itemsById: { "item-1": item({ units: 10 }) },
    });
    expect(result.status).toBe("executed");
    expect(result.failedItemIds).toEqual(["item-1"]);
    expect(result.consumedItemIds).toEqual([]);
    const updates = callLog.filter((c) => c.table === "menu_recipes" && c.method === "update");
    expect(updates).toHaveLength(2);
    expect(updates[1]!.args).toEqual([{ cooked_at: null }]);
  });
});

describe("importMenuPlan", () => {
  const payload = {
    days: [{ date: "2026-12-09", meals: { breakfast: [] } }],
  };

  test("import_menu_plan RPC を呼び、件数を返す", async () => {
    rpcResponse = { data: { days: 1, recipes: 0, linked: 0 }, error: null };

    const result = await importMenuPlan(payload);

    expect(result).toEqual({ days: 1, recipes: 0, linked: 0 });
    expect(callLog).toEqual([
      { table: "rpc:import_menu_plan", method: "rpc", args: [{ p_payload: payload }] },
    ]);
  });

  test("RPC エラーなら throw", async () => {
    rpcResponse = { data: null, error: { message: "days contains duplicate dates" } };
    await expect(importMenuPlan(payload)).rejects.toThrow("duplicate dates");
  });

  test("想定外の戻り値なら throw", async () => {
    rpcResponse = { data: "oops", error: null };
    await expect(importMenuPlan(payload)).rejects.toThrow("Unexpected");
  });
});

describe("invalidateAfterMenuImport (#1361)", () => {
  test("献立のクエリは取り直すが、取り込みプレビューの既存レシピは取り直さない", async () => {
    const qc = new QueryClient();
    const dayKey = menuDayQueryKey("2026-12-16");
    const existingKey = ["menus", "import-existing", ["2026-12-16"]];
    const otherKey = ["items"];
    qc.setQueryData(dayKey, { breakfast: [], lunch: [], dinner: [] });
    qc.setQueryData(existingKey, []);
    qc.setQueryData(otherKey, []);

    await invalidateAfterMenuImport(qc);

    expect(qc.getQueryState(dayKey)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(existingKey)?.isInvalidated).toBe(false);
    expect(qc.getQueryState(otherKey)?.isInvalidated).toBe(false);
    qc.clear();
  });
});

describe("createAddMenuShoppingItems (#1336)", () => {
  test("1 件ずつ指定数量・メモ付きで追加し、追加件数を返す", async () => {
    const upsert = mock(async () => ({}));
    const add = createAddMenuShoppingItems(upsert);
    const result = await add({
      items: [
        { name: "卵", linkedItemId: "item-egg", desiredUnits: 3 },
        { name: "塩", linkedItemId: null, desiredUnits: 1 },
      ],
      note: "献立: 親子丼",
    });
    expect(result).toEqual({ added: 2, failed: 0 });
    expect(upsert.mock.calls).toEqual([
      [{ name: "卵", desired_units: 3, note: "献立: 親子丼", linked_item_id: "item-egg" }],
      [{ name: "塩", desired_units: 1, note: "献立: 親子丼", linked_item_id: null }],
    ]);
  });

  test("一部が失敗しても続け、失敗件数を返す", async () => {
    let call = 0;
    const upsert = mock(async () => {
      call++;
      if (call === 1) throw new Error("boom");
      return {};
    });
    const result = await createAddMenuShoppingItems(upsert)({
      items: [
        { name: "a", linkedItemId: null, desiredUnits: 1 },
        { name: "b", linkedItemId: null, desiredUnits: 1 },
      ],
      note: null,
    });
    expect(result).toEqual({ added: 1, failed: 1 });
  });

  test("オフラインなら何も追加せず OfflineError", async () => {
    setOnline(false);
    const upsert = mock(async () => ({}));
    await expect(
      createAddMenuShoppingItems(upsert)({
        items: [{ name: "a", linkedItemId: null, desiredUnits: 1 }],
        note: null,
      }),
    ).rejects.toBeInstanceOf(TestOfflineError);
    expect(upsert).not.toHaveBeenCalled();
  });

  test("途中でオフラインになったら残りを中断して OfflineError", async () => {
    const upsert = mock(async () => {
      throw new TestOfflineError();
    });
    await expect(
      createAddMenuShoppingItems(upsert)({
        items: [
          { name: "a", linkedItemId: null, desiredUnits: 1 },
          { name: "b", linkedItemId: null, desiredUnits: 1 },
        ],
        note: null,
      }),
    ).rejects.toBeInstanceOf(TestOfflineError);
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});

describe("createUndoCookMenuRecipe (#1342)", () => {
  const lotUndo = (lotId: string, unitsAfter: number) => ({
    kind: "lot" as const,
    itemId: "item-1",
    lotId,
    unitsBefore: unitsAfter + 1,
    openedRemainingBefore: null,
    openedAtBefore: null,
    unitsAfter,
    openedRemainingAfter: null,
    logId: null,
  });

  test("消費を逆順に戻し、cooked_at を作る前の値に戻す", async () => {
    const order: string[] = [];
    const undoConsume = mock(async (undo: { lotId?: string }) => {
      order.push(undo.lotId ?? "");
    });
    await createUndoCookMenuRecipe(undoConsume)({
      recipeId: "r1",
      consumeUndos: [lotUndo("lot-a", 2), lotUndo("lot-a", 1)],
      previousCookedAt: "2026-12-07T10:00:00Z",
    });
    expect(undoConsume).toHaveBeenCalledTimes(2);
    expect(
      (undoConsume.mock.calls as unknown as [{ unitsAfter: number }][]).map(([u]) => u.unitsAfter),
    ).toEqual([1, 2]);
    expect(order).toEqual(["lot-a", "lot-a"]);
    expect(callLog).toEqual([
      { table: "menu_recipes", method: "update", args: [{ cooked_at: "2026-12-07T10:00:00Z" }] },
      { table: "menu_recipes", method: "eq", args: ["id", "r1"] },
    ]);
  });

  test("戻せた分を 1 件ずつ通知する（再試行で戻し済みの分を飛ばすため）", async () => {
    const first = lotUndo("lot-a", 2);
    const second = lotUndo("lot-b", 1);
    const undone: unknown[] = [];
    let call = 0;
    const undoConsume = mock(async () => {
      call++;
      if (call === 2) throw new Error("conflict");
    });
    await expect(
      createUndoCookMenuRecipe(undoConsume)({
        recipeId: "r1",
        consumeUndos: [first, second],
        previousCookedAt: null,
        onConsumeUndone: (undo) => undone.push(undo),
      }),
    ).rejects.toThrow("conflict");
    // 逆順なので second が先に戻り、first で失敗
    expect(undone).toEqual([second]);
  });

  test("在庫を動かしていなくても cooked_at は戻す（初回なら null）", async () => {
    const undoConsume = mock(async () => {});
    await createUndoCookMenuRecipe(undoConsume)({
      recipeId: "r1",
      consumeUndos: [],
      previousCookedAt: null,
    });
    expect(undoConsume).not.toHaveBeenCalled();
    expect(callLog[0]).toEqual({
      table: "menu_recipes",
      method: "update",
      args: [{ cooked_at: null }],
    });
  });

  test("在庫を戻せなかったら cooked_at は戻さず throw する", async () => {
    const undoConsume = mock(async () => {
      throw new Error("conflict");
    });
    await expect(
      createUndoCookMenuRecipe(undoConsume)({
        recipeId: "r1",
        consumeUndos: [lotUndo("lot-a", 1)],
        previousCookedAt: null,
      }),
    ).rejects.toThrow("conflict");
    expect(callLog.filter((c) => c.table === "menu_recipes")).toEqual([]);
  });

  test("cooked_at の更新に失敗したら throw する", async () => {
    responseQueues.menu_recipes = [{ data: null, error: { message: "update failed" } }];
    await expect(
      createUndoCookMenuRecipe(mock(async () => {}))({
        recipeId: "r1",
        consumeUndos: [],
        previousCookedAt: null,
      }),
    ).rejects.toThrow("update failed");
  });

  test("オフラインなら何もせず OfflineError", async () => {
    setOnline(false);
    const undoConsume = mock(async () => {});
    await expect(
      createUndoCookMenuRecipe(undoConsume)({
        recipeId: "r1",
        consumeUndos: [lotUndo("lot-a", 1)],
        previousCookedAt: null,
      }),
    ).rejects.toBeInstanceOf(TestOfflineError);
    expect(undoConsume).not.toHaveBeenCalled();
  });
});
