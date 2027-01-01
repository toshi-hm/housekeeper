import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";

interface SupabaseResponse {
  data: unknown;
  error: unknown;
}

let callLog: Array<{ table: string; method: string; args: unknown[] }> = [];
const responseQueues: Record<string, SupabaseResponse[]> = {};

const defaultResponse: SupabaseResponse = { data: null, error: null };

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
    limit: chainMethod("limit"),
    order: chainMethod("order"),
    not: chainMethod("not"),
    is: chainMethod("is"),
    range: chainMethod("range"),
    insert: chainMethod("insert"),
    update: chainMethod("update"),
    single: () => {
      callLog.push({ table, method: "single", args: [] });
      return Promise.resolve(response);
    },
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

const getUserMock = mock(() => Promise.resolve({ data: { user: { id: "user-1" } }, error: null }));

interface RpcResponse {
  data: unknown;
  error: { code?: string; message?: string } | null;
}

const rpcResponseQueues: Record<string, RpcResponse[]> = {};
let rpcCallLog: Array<{ fn: string; args: unknown }> = [];

const rpcMock = mock((fn: string, args: unknown) => {
  rpcCallLog.push({ fn, args });
  const queue = rpcResponseQueues[fn];
  const response = queue && queue.length > 0 ? queue.shift()! : { data: null, error: null };
  return Promise.resolve(response);
});

mock.module("@/lib/supabase", () => ({
  supabase: { from: fromMock, auth: { getUser: getUserMock }, rpc: rpcMock },
}));

const {
  createCategory,
  updateCategory,
  createStorageLocation,
  updateStorageLocation,
  deleteCategory,
  deleteStorageLocation,
  reorderCategories,
  fetchCategoryUsageCounts,
  fetchLocationUsageCounts,
  DuplicateNameError,
  InvalidNameLengthError,
  CategoryInUseError,
  LocationInUseError,
  useDeleteStorageLocation,
} = await import("@/hooks/useMasterData");
const { ToastContext } = await import("@/lib/toast-context");

beforeEach(() => {
  callLog = [];
  rpcCallLog = [];
  for (const key of Object.keys(responseQueues)) delete responseQueues[key];
  for (const key of Object.keys(rpcResponseQueues)) delete rpcResponseQueues[key];
  getUserMock.mockClear();
  rpcMock.mockClear();
});

describe("createCategory", () => {
  test("41文字以上の名前はInvalidNameLengthErrorをthrowする (#470)", async () => {
    await expect(createCategory("a".repeat(41))).rejects.toBeInstanceOf(InvalidNameLengthError);
  });

  test("空文字はInvalidNameLengthErrorをthrowする (#470)", async () => {
    await expect(createCategory("")).rejects.toBeInstanceOf(InvalidNameLengthError);
  });

  test("一意制約違反(23505)の場合、既存行を返さずDuplicateNameErrorをthrowする (#502)", async () => {
    responseQueues.categories = [{ data: null, error: { code: "23505" } }];
    await expect(createCategory("冷蔵庫")).rejects.toBeInstanceOf(DuplicateNameError);

    const findCall = callLog.find((c) => c.table === "categories" && c.method === "eq");
    expect(findCall).toBeUndefined();
  });

  test("成功時は作成したカテゴリを返す", async () => {
    responseQueues.categories = [
      { data: { id: "cat-1", name: "冷蔵庫", color: null }, error: null },
    ];
    const result = await createCategory("冷蔵庫");
    expect(result).toEqual({ id: "cat-1", name: "冷蔵庫", color: null });
  });
});

describe("createCategory の並び順 (#1566)", () => {
  test.each([
    { name: "並べ替え済みなら末尾", rows: [{ sort_order: 4 }], expected: 5 },
    { name: "並べ替えていなければ 0 のまま", rows: [{ sort_order: 0 }], expected: 0 },
    { name: "最初のカテゴリは 0", rows: [], expected: 0 },
  ])("$name", async ({ rows, expected }) => {
    responseQueues.categories = [
      { data: { id: "cat-9", name: "新規" }, error: null },
      { data: rows, error: null },
    ];
    await createCategory("新規");
    const insert = callLog.find((c) => c.table === "categories" && c.method === "insert");
    expect(insert?.args[0]).toMatchObject({ sort_order: expected });
  });
});

describe("updateCategory", () => {
  test("一意制約違反(23505)の場合、DuplicateNameErrorをthrowする (#502)", async () => {
    responseQueues.categories = [{ data: null, error: { code: "23505" } }];
    await expect(updateCategory("cat-1", "冷蔵庫")).rejects.toBeInstanceOf(DuplicateNameError);
  });

  test("41文字以上の名前はInvalidNameLengthErrorをthrowする (#470)", async () => {
    await expect(updateCategory("cat-1", "a".repeat(41))).rejects.toBeInstanceOf(
      InvalidNameLengthError,
    );
  });
});

describe("createStorageLocation", () => {
  test("一意制約違反(23505)の場合、既存行を返さずDuplicateNameErrorをthrowする (#502)", async () => {
    responseQueues.storage_locations = [{ data: null, error: { code: "23505" } }];
    await expect(createStorageLocation("キッチン")).rejects.toBeInstanceOf(DuplicateNameError);

    const findCall = callLog.find((c) => c.table === "storage_locations" && c.method === "eq");
    expect(findCall).toBeUndefined();
  });

  test("41文字以上の名前はInvalidNameLengthErrorをthrowする (#470)", async () => {
    await expect(createStorageLocation("a".repeat(41))).rejects.toBeInstanceOf(
      InvalidNameLengthError,
    );
  });
});

describe("updateStorageLocation", () => {
  test("一意制約違反(23505)の場合、DuplicateNameErrorをthrowする (#502)", async () => {
    responseQueues.storage_locations = [{ data: null, error: { code: "23505" } }];
    await expect(updateStorageLocation("loc-1", "キッチン")).rejects.toBeInstanceOf(
      DuplicateNameError,
    );
  });

  test("41文字以上の名前はInvalidNameLengthErrorをthrowする (#470)", async () => {
    await expect(updateStorageLocation("loc-1", "a".repeat(41))).rejects.toBeInstanceOf(
      InvalidNameLengthError,
    );
  });
});

describe("deleteCategory (#491)", () => {
  test("delete_category_if_unused RPCを呼び出す（使用中チェックと削除を単一のアトミック操作にする）", async () => {
    await deleteCategory("cat-1");
    expect(rpcCallLog).toEqual([{ fn: "delete_category_if_unused", args: { p_id: "cat-1" } }]);

    const fromCall = callLog.find((c) => c.table === "categories" && c.method === "delete");
    expect(fromCall).toBeUndefined();
  });

  test("RPCがHK001を返した場合（削除確認待ち中に他デバイスから割り当てられた等）、CategoryInUseErrorをthrowする", async () => {
    rpcResponseQueues.delete_category_if_unused = [
      { data: null, error: { code: "HK001", message: "category is in use" } },
    ];
    await expect(deleteCategory("cat-1")).rejects.toBeInstanceOf(CategoryInUseError);
  });

  test("その他のDBエラーはそのままthrowする", async () => {
    rpcResponseQueues.delete_category_if_unused = [
      { data: null, error: { code: "23503", message: "fk violation" } },
    ];
    await expect(deleteCategory("cat-1")).rejects.toMatchObject({ code: "23503" });
  });
});

describe("reorderCategories (#1008)", () => {
  test("渡した順序どおりに0始まりの連番でsort_orderを更新する", async () => {
    await reorderCategories(["cat-3", "cat-1", "cat-2"]);

    const updateCalls = callLog.filter((c) => c.table === "categories" && c.method === "update");
    expect(updateCalls.map((c) => (c.args[0] as { sort_order: number }).sort_order)).toEqual([
      0, 1, 2,
    ]);

    const eqIdCalls = callLog.filter(
      (c) => c.table === "categories" && c.method === "eq" && c.args[0] === "id",
    );
    expect(eqIdCalls.map((c) => c.args[1])).toEqual(["cat-3", "cat-1", "cat-2"]);
  });

  test("いずれかの更新がエラーを返した場合はthrowする", async () => {
    responseQueues.categories = [
      { data: null, error: null },
      { data: null, error: { message: "boom" } },
    ];
    await expect(reorderCategories(["cat-1", "cat-2"])).rejects.toMatchObject({
      message: "boom",
    });
  });
});

describe("deleteStorageLocation (#491)", () => {
  test("delete_storage_location_if_unused RPCを呼び出す（使用中チェックと削除を単一のアトミック操作にする）", async () => {
    await deleteStorageLocation("loc-1");
    expect(rpcCallLog).toEqual([
      { fn: "delete_storage_location_if_unused", args: { p_id: "loc-1" } },
    ]);

    const fromCall = callLog.find((c) => c.table === "storage_locations" && c.method === "delete");
    expect(fromCall).toBeUndefined();
  });

  test("RPCがHK002を返した場合、LocationInUseErrorをthrowする", async () => {
    rpcResponseQueues.delete_storage_location_if_unused = [
      { data: null, error: { code: "HK002", message: "storage location is in use" } },
    ];
    await expect(deleteStorageLocation("loc-1")).rejects.toBeInstanceOf(LocationInUseError);
  });
});

describe("useDeleteStorageLocation", () => {
  test("成功時に間取りのマーカー・配置キャッシュも無効化する (#1227)", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = mock(() => Promise.resolve());
    qc.invalidateQueries = invalidateSpy as unknown as typeof qc.invalidateQueries;
    const stubToast = { toasts: [], toast: () => {}, dismiss: () => {} };
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ToastContext, { value: stubToast }, children),
      );

    const { result } = renderHook(() => useDeleteStorageLocation(), { wrapper });
    result.current.mutate("loc-1");

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: unknown[] }).queryKey,
    );
    expect(invalidatedKeys).toContainEqual(["floor-plan-storage-location-markers"]);
    expect(invalidatedKeys).toContainEqual(["floor-plan-placements"]);
  });
});

describe("使用件数の集計 (#1312)", () => {
  const rows = (col: string, id: string, n: number) =>
    Array.from({ length: n }, () => ({ [col]: id }));

  test("カテゴリ: 1000 行を超えても全ページを取得して集計する", async () => {
    responseQueues.items = [
      { data: rows("category_id", "c1", 1000), error: null },
      { data: rows("category_id", "c2", 5), error: null },
    ];
    const result = await fetchCategoryUsageCounts();
    expect(result).toEqual({ c1: 1000, c2: 5 });
    const ranges = callLog.filter((c) => c.method === "range").map((c) => c.args);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  test("保管場所: 1000 行を超えても全ページを取得して集計する", async () => {
    responseQueues.items = [
      { data: rows("storage_location_id", "l1", 1000), error: null },
      { data: rows("storage_location_id", "l1", 3), error: null },
    ];
    expect(await fetchLocationUsageCounts()).toEqual({ l1: 1003 });
  });

  test("エラー時は throw する", async () => {
    responseQueues.items = [{ data: null, error: new Error("boom") }];
    await expect(fetchCategoryUsageCounts()).rejects.toThrow("boom");
  });
});
