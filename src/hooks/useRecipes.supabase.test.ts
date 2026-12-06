import { beforeEach, describe, expect, mock, test } from "bun:test";

const rpcMock = mock(() => Promise.resolve({ data: null, error: null }));

// from(table).select().order().order().range(from, to) を再現し、テーブルごとの全行から
// 要求された範囲だけを返す（PostgREST の 1000 行上限ページングの再現用）。
const tableRows: Record<string, unknown[]> = {};
const rangeCalls: Array<{ table: string; from: number; to: number }> = [];
const fromMock = mock((table: string) => {
  const builder = {
    select: () => builder,
    order: () => builder,
    range: (from: number, to: number) => {
      rangeCalls.push({ table, from, to });
      return Promise.resolve({ data: (tableRows[table] ?? []).slice(from, to + 1), error: null });
    },
  };
  return builder;
});

mock.module("@/lib/supabase", () => ({
  supabase: { rpc: rpcMock, from: fromMock },
}));

// requireOnline() は navigator.onLine を見るため、テスト環境ではオンライン扱いにしておく。
mock.module("@/lib/requireOnline", () => ({
  OfflineError: class OfflineError extends Error {
    readonly isOffline = true;
  },
  ConcurrentUpdateError: class ConcurrentUpdateError extends Error {},
  requireOnline: () => undefined,
}));

const { fetchRecipes, saveRecipe } = await import("@/hooks/useRecipes");

describe("saveRecipe (#1126)", () => {
  beforeEach(() => {
    rpcMock.mockClear();
    rpcMock.mockImplementation(() => Promise.resolve({ data: "recipe-1", error: null }));
  });

  test("レシピ本体と構成アイテムの入れ替えを単一のRPC呼び出しにまとめる", async () => {
    await saveRecipe({
      id: "recipe-1",
      name: "朝のコーヒー",
      items: [
        { item_id: "item-1", amount: 1 },
        { item_id: "item-2", amount: 0 }, // amount<=0 は保存対象外
        { item_id: "", amount: 1 }, // item_id 未選択も保存対象外
        { item_id: "item-3", amount: 2 },
      ],
    });

    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("save_recipe", {
      p_id: "recipe-1",
      p_name: "朝のコーヒー",
      p_items: [
        { item_id: "item-1", amount: 1 },
        { item_id: "item-3", amount: 2 },
      ],
    });
  });

  test("新規レシピの場合は p_id に null を渡す", async () => {
    await saveRecipe({ name: "新レシピ", items: [{ item_id: "item-1", amount: 1 }] });

    expect(rpcMock).toHaveBeenCalledWith("save_recipe", {
      p_id: null,
      p_name: "新レシピ",
      p_items: [{ item_id: "item-1", amount: 1 }],
    });
  });

  test("RPCがエラーを返した場合は例外を投げ、部分的な状態変化が起きたように見せない", async () => {
    rpcMock.mockImplementation(() =>
      Promise.resolve({ data: null, error: { message: "network error" } }),
    );

    await expect(saveRecipe({ id: "recipe-1", name: "朝のコーヒー", items: [] })).rejects.toThrow(
      "network error",
    );
  });
});

describe("fetchRecipes (#1315)", () => {
  beforeEach(() => {
    rangeCalls.length = 0;
    for (const key of Object.keys(tableRows)) delete tableRows[key];
  });

  test("recipe_items が 1000 行を超えても全件取得し、レシピごとに振り分ける", async () => {
    tableRows.recipes = [
      { id: "r1", name: "A" },
      { id: "r2", name: "B" },
    ];
    tableRows.recipe_items = Array.from({ length: 1500 }, (_, i) => ({
      id: `ri-${i}`,
      recipe_id: i < 1200 ? "r1" : "r2",
    }));

    const result = await fetchRecipes();

    expect(result.find((r) => r.id === "r1")?.items.length).toBe(1200);
    expect(result.find((r) => r.id === "r2")?.items.length).toBe(300);
    expect(rangeCalls.filter((c) => c.table === "recipe_items").map((c) => [c.from, c.to])).toEqual(
      [
        [0, 999],
        [1000, 1999],
      ],
    );
  });

  test("レシピが 0 件なら空配列を返す", async () => {
    expect(await fetchRecipes()).toEqual([]);
  });
});
