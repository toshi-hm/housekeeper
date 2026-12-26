import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { createElement, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import i18n from "@/lib/i18n";
import type { Item } from "@/types/item";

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
    is: chainMethod("is"),
    gt: chainMethod("gt"),
    limit: chainMethod("limit"),
    order: chainMethod("order"),
    insert: chainMethod("insert"),
    update: chainMethod("update"),
    delete: chainMethod("delete"),
    single: () => {
      callLog.push({ table, method: "single", args: [] });
      return Promise.resolve(response);
    },
    maybeSingle: () => {
      callLog.push({ table, method: "maybeSingle", args: [] });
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

mock.module("@/lib/supabase", () => ({
  supabase: { from: fromMock, auth: { getUser: getUserMock } },
}));

const { useCalendarConsume } = await import("@/hooks/useCalendarConsume");
const { ConcurrentUpdateError } = await import("@/lib/requireOnline");
const { ToastContext } = await import("@/lib/toast-context");

const makeWrapper = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const stubToast = { toasts: [], toast: () => {}, dismiss: () => {} };
  return ({ children }: { children: ReactNode }) =>
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        I18nextProvider,
        { i18n },
        createElement(ToastContext, { value: stubToast }, children),
      ),
    );
};

const makeItem = (overrides: Partial<Item> = {}): Item => ({
  id: "item-1",
  user_id: "user-1",
  name: "テスト商品",
  barcode: null,
  category_id: null,
  storage_location_id: null,
  units: 2,
  content_amount: 1,
  content_unit: "個",
  opened_remaining: null,
  purchase_date: null,
  expiry_date: null,
  notes: null,
  image_path: null,
  deleted_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

// Build an expiry_date guaranteed to fall within "this month" regardless of
// the host clock, matching useCalendarConsume.check's calendarCheckCutoff.
const todayStr = (() => {
  const today = new Date();
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, "0");
  const d = String(today.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
})();

const nextMonthStr = (() => {
  const nextMonth = new Date();
  nextMonth.setMonth(nextMonth.getMonth() + 1, 15);
  const y = nextMonth.getFullYear();
  const m = String(nextMonth.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}-15`;
})();

beforeEach(() => {
  callLog = [];
  for (const key of Object.keys(responseQueues)) delete responseQueues[key];
  getUserMock.mockClear();
});

describe("useCalendarConsume.check", () => {
  test("消費ログinsert成功時、対象ロットをゼロ化し在庫(items)を再集計する", async () => {
    const targetLot = {
      id: "lot-1",
      units: 2,
      opened_remaining: 0.3,
      expiry_date: todayStr,
    };
    responseQueues.item_lots = [
      {
        data: [targetLot, { id: "lot-2", units: 1, opened_remaining: null, expiry_date: todayStr }],
        error: null,
      }, // FEFO select
      { data: { id: "lot-1" }, error: null }, // conditional zero-out update
      { data: [{ units: 0, expiry_date: null, opened_remaining: null }], error: null }, // syncItemAggregate read
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate item read
      { data: null, error: null }, // syncItemAggregate update
      { data: null, error: null }, // maybeAutoReorder item select (見つからず何もしない)
    ];
    responseQueues.consumption_logs = [{ data: { id: "log-1" }, error: null }];

    const { result } = renderHook(() => useCalendarConsume(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.check(makeItem({ units: 2 }));
    });

    const lotUpdateCall = callLog.find((c) => c.table === "item_lots" && c.method === "update");
    expect(lotUpdateCall?.args[0]).toMatchObject({ units: 0, opened_remaining: null });

    const lotEqCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "eq");
    expect(lotEqCalls).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["item_id", "item-1"],
    });
    expect(lotEqCalls).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["id", "lot-1"],
    });
    expect(lotEqCalls).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["units", 2],
    });
    expect(lotEqCalls).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["opened_remaining", 0.3],
    });
    const orderCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "order");
    expect(orderCalls).toEqual([
      {
        table: "item_lots",
        method: "order",
        args: ["effective_expiry_date", { ascending: true, nullsFirst: false }],
      },
      { table: "item_lots", method: "order", args: ["created_at", { ascending: true }] },
    ]);

    const logInsertCall = callLog.find(
      (c) => c.table === "consumption_logs" && c.method === "insert",
    );
    expect(logInsertCall?.args[0]).toMatchObject({
      item_id: "item-1",
      user_id: "user-1",
      delta_amount: 1.3,
      delta_unit: "個",
      units_before: 2,
      units_after: 0,
      opened_remaining_before: 0.3,
      opened_remaining_after: null,
    });

    const itemsUpdateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(itemsUpdateCall).toBeDefined();
    expect(itemsUpdateCall?.args[0]).toMatchObject({ units: 0, opened_remaining: null });

    await waitFor(() =>
      expect(result.current.pendingRemovalList).toContainEqual({
        lotId: "lot-1",
        itemId: "item-1",
        itemName: "テスト商品",
      }),
    );
  });

  test("consumption_logsのinsertが失敗しても在庫更新(syncItemAggregate)は継続する (#441)", async () => {
    const targetLot = {
      id: "lot-1",
      units: 1,
      opened_remaining: null,
      expiry_date: todayStr,
    };
    responseQueues.item_lots = [
      { data: [targetLot], error: null },
      { data: { id: "lot-1" }, error: null },
      { data: [{ units: 0, expiry_date: null, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
      { data: null, error: null }, // maybeAutoReorder item select (見つからず何もしない)
    ];
    responseQueues.consumption_logs = [{ data: null, error: { message: "insert failed" } }];

    const { result } = renderHook(() => useCalendarConsume(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.check(makeItem({ units: 1 }));
    });

    const itemsUpdateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(itemsUpdateCall).toBeDefined();

    await waitFor(() =>
      expect(result.current.pendingRemovalList).toContainEqual({
        lotId: "lot-1",
        itemId: "item-1",
        itemName: "テスト商品",
      }),
    );
  });

  test("消費後にauto_reorderの閾値を満たすと、買い物リストへ自動追加する (#895)", async () => {
    const targetLot = {
      id: "lot-1",
      units: 1,
      opened_remaining: null,
      expiry_date: todayStr,
    };
    responseQueues.item_lots = [
      { data: [targetLot], error: null }, // FEFO select
      { data: { id: "lot-1" }, error: null }, // conditional zero-out update
      { data: [{ units: 0, expiry_date: null, opened_remaining: null }], error: null }, // syncItemAggregate read
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate item read
      { data: null, error: null }, // syncItemAggregate update
      {
        data: {
          id: "item-1",
          user_id: "user-1",
          name: "テスト商品",
          units: 0,
          auto_reorder: true,
          reorder_threshold: 1,
        },
        error: null,
      }, // maybeAutoReorder item select
    ];
    responseQueues.shopping_list_items = [
      { data: [], error: null }, // mergeAutoReorderRow: 重複planned行なし
      { data: { id: "shopping-new", updated_at: "2026-01-02T00:00:00Z" }, error: null }, // 自動追加のinsert
    ];
    responseQueues.consumption_logs = [{ data: { id: "log-1" }, error: null }];

    const { result } = renderHook(() => useCalendarConsume(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.check(makeItem({ units: 1 }));
    });

    const shoppingInsertCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "insert",
    );
    expect(shoppingInsertCall?.args[0]).toMatchObject({
      linked_item_id: "item-1",
      auto_added: true,
    });

    // #1470: 元に戻すと、その消費で自動追加した行も取り消す
    callLog = [];
    responseQueues.item_lots = [{ data: { id: "lot-1" }, error: null }];
    responseQueues.items = [{ data: { content_amount: 1 }, error: null }];
    const lotId = result.current.pendingRemovalList[0]!.lotId;
    await act(async () => {
      await result.current.undo(lotId);
    });
    const rowCalls = callLog.filter((c) => c.table === "shopping_list_items");
    expect(rowCalls.some((c) => c.method === "delete")).toBe(true);
    expect(rowCalls.find((c) => c.method === "eq")?.args).toEqual(["id", "shopping-new"]);
  });

  test("今月中に期限が来る有効なロットが無い場合、在庫更新をせずに終了する", async () => {
    responseQueues.item_lots = [
      {
        data: [
          { id: "future", units: 1, opened_remaining: null, expiry_date: nextMonthStr },
          { id: "unknown", units: 1, opened_remaining: null, expiry_date: null },
          { id: "empty", units: 0, opened_remaining: null, expiry_date: todayStr },
        ],
        error: null,
      },
    ];

    const { result } = renderHook(() => useCalendarConsume(), { wrapper: makeWrapper() });

    let consumed: boolean | undefined;
    await act(async () => {
      consumed = await result.current.check(makeItem());
    });

    // #1388: 何も消費しなかったことを呼び出し側へ返す
    expect(consumed).toBe(false);
    const lotUpdateCall = callLog.find((c) => c.table === "item_lots" && c.method === "update");
    expect(lotUpdateCall).toBeUndefined();
    expect(result.current.pendingRemovalList).toEqual([]);
  });

  test("月末の週は「今週」欄に出る翌月初め期限のロットも消費する (#1387)", async () => {
    setSystemTime(new Date(2026, 11, 28, 10, 0, 0));
    try {
      responseQueues.item_lots = [
        {
          data: [{ id: "lot-jan", units: 1, opened_remaining: null, expiry_date: "2027-01-02" }],
          error: null,
        },
      ];
      const { result } = renderHook(() => useCalendarConsume(), { wrapper: makeWrapper() });

      await act(async () => {
        await result.current.check(makeItem()).catch(() => undefined);
      });

      const lotUpdateCall = callLog.find((c) => c.table === "item_lots" && c.method === "update");
      expect(lotUpdateCall).toBeDefined();
    } finally {
      setSystemTime();
    }
  });

  test("同時更新で対象ロットが変化済みなら競合として扱い、ログを作らない", async () => {
    responseQueues.item_lots = [
      {
        data: [{ id: "lot-1", units: 1, opened_remaining: null, expiry_date: todayStr }],
        error: null,
      },
      { data: null, error: null },
    ];
    const { result } = renderHook(() => useCalendarConsume(), { wrapper: makeWrapper() });

    await act(async () => {
      await expect(result.current.check(makeItem())).rejects.toBeInstanceOf(ConcurrentUpdateError);
    });

    expect(callLog.some((c) => c.table === "consumption_logs" && c.method === "insert")).toBe(
      false,
    );
    expect(result.current.pendingRemovalList).toEqual([]);
  });
});

describe("useCalendarConsume.undo", () => {
  // #762: check() が行うゼロ化(units:0, opened_remaining:null)からの復元は、
  // ロットがまだその状態のままであることを条件にした楽観的排他制御付きupdateで
  // 行われる。
  test("undo(lotId)は消費直後の状態(units:0, opened_remaining:null)と一致する行だけを復元対象にする", async () => {
    const targetLot = {
      id: "lot-1",
      units: 2,
      opened_remaining: 0.3,
      expiry_date: todayStr,
    };
    responseQueues.item_lots = [
      { data: [targetLot], error: null }, // FEFO select (check)
      { data: { id: "lot-1" }, error: null }, // conditional zero-out update (check)
      { data: [{ units: 0, expiry_date: null, opened_remaining: null }], error: null }, // syncItemAggregate read (check)
      { data: { id: "lot-1", units: 0, opened_remaining: null }, error: null }, // conditional restore update (undo)
      { data: [{ units: 2, expiry_date: null, opened_remaining: 0.3 }], error: null }, // syncItemAggregate read (undo)
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate (check)
      { data: null, error: null }, // syncItemAggregate update (check)
      { data: null, error: null }, // maybeAutoReorder item select (check、見つからず何もしない)
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate (undo)
      { data: null, error: null }, // syncItemAggregate update (undo)
    ];
    responseQueues.consumption_logs = [{ data: { id: "log-1" }, error: null }]; // insert (check)

    const { result } = renderHook(() => useCalendarConsume(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.check(makeItem({ units: 2 }));
    });
    await waitFor(() => expect(result.current.pendingRemovalList).toHaveLength(1));

    await act(async () => {
      await result.current.undo("lot-1");
    });

    const lotEqCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "eq");
    expect(lotEqCalls).toContainEqual({ table: "item_lots", method: "eq", args: ["units", 0] });
    const lotIsCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "is");
    expect(lotIsCalls).toContainEqual({
      table: "item_lots",
      method: "is",
      args: ["opened_remaining", null],
    });

    const lotUpdateCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "update");
    expect(lotUpdateCalls[1]?.args[0]).toMatchObject({ units: 2, opened_remaining: 0.3 });

    const logDeleteCall = callLog.find(
      (c) => c.table === "consumption_logs" && c.method === "delete",
    );
    expect(logDeleteCall).toBeDefined();
  });

  test("復元対象のロットが既に変化している場合はConcurrentUpdateErrorとなりロットを上書きしない", async () => {
    const targetLot = {
      id: "lot-1",
      units: 1,
      opened_remaining: null,
      expiry_date: todayStr,
    };
    responseQueues.item_lots = [
      { data: [targetLot], error: null }, // FEFO select (check)
      { data: { id: "lot-1" }, error: null }, // conditional zero-out update (check)
      { data: [{ units: 0, expiry_date: null, opened_remaining: null }], error: null }, // syncItemAggregate read (check)
      { data: null, error: null }, // conditional restore update (undo) — 0行ヒット
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
      { data: null, error: null }, // maybeAutoReorder item select (見つからず何もしない)
    ];
    responseQueues.consumption_logs = [{ data: { id: "log-1" }, error: null }];

    const { result } = renderHook(() => useCalendarConsume(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.check(makeItem({ units: 1 }));
    });
    await waitFor(() => expect(result.current.pendingRemovalList).toHaveLength(1));

    await act(async () => {
      await expect(result.current.undo("lot-1")).rejects.toBeInstanceOf(ConcurrentUpdateError);
    });

    expect(callLog.some((c) => c.table === "consumption_logs" && c.method === "delete")).toBe(
      false,
    );
  });
});
