import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";

import { computeConsumption } from "@/types/item";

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
    not: chainMethod("not"),
    or: chainMethod("or"),
    in: chainMethod("in"),
    limit: chainMethod("limit"),
    order: chainMethod("order"),
    range: chainMethod("range"),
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

const {
  consumeLot,
  createLot,
  latestLotPurchaseDate,
  restoreLotConsumption,
  syncItemAggregate,
  useAllItemLotsFull,
  useConsumeLot,
  useCreateLot,
  useUpdateLot,
} = await import("@/hooks/useItemLots");
const { ConcurrentUpdateError } = await import("@/lib/requireOnline");
const { ToastContext } = await import("@/lib/toast-context");

const makeWrapper = (toastSpy?: (message: string, variant?: string) => void) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const stubToast = { toasts: [], toast: toastSpy ?? (() => {}), dismiss: () => {} };
  return ({ children }: { children: ReactNode }) =>
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(ToastContext, { value: stubToast }, children),
    );
};

beforeEach(() => {
  callLog = [];
  for (const key of Object.keys(responseQueues)) delete responseQueues[key];
});

test("JSON backup query includes the full freezing cycle and split identity", async () => {
  const lot = {
    id: "lot-1",
    item_id: "item-1",
    origin_lot_id: "origin-1",
    units: 3,
    purchased_units: 2,
    opened_remaining: null,
    unit_price: 100,
    purchase_date: "2026-12-15",
    expiry_date: "2026-12-20",
    store_name: null,
    opened_at: null,
    frozen_at: "2026-12-18T00:00:00Z",
    thawed_at: null,
    freeze_days: 30,
    thaw_days: 2,
  };
  responseQueues.item_lots = [{ data: [lot], error: null }];
  const { result } = renderHook(() => useAllItemLotsFull(), { wrapper: makeWrapper() });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toEqual([lot]);
  const selected = callLog.find((call) => call.table === "item_lots" && call.method === "select")
    ?.args[0];
  expect(typeof selected).toBe("string");
  for (const key of ["id", "origin_lot_id", "frozen_at", "thawed_at", "freeze_days", "thaw_days"]) {
    expect(String(selected).split(", ")).toContain(key);
  }
});

describe("consumeLot", () => {
  const baseLot = {
    id: "lot-1",
    user_id: "user-1",
    item_id: "item-1",
    units: 3,
    opened_remaining: null,
    purchase_date: null,
    expiry_date: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const item = { content_amount: 1, content_unit: "個" };

  test("同一ロットへの更新が他リクエストと競合すると ConcurrentUpdateError を投げる (#432)", async () => {
    // The row was already changed by another request, so the conditional
    // update matches 0 rows and comes back with no data.
    responseQueues.item_lots = [{ data: null, error: null }];

    await expect(consumeLot({ lot: baseLot, item, deltaAmount: 1 })).rejects.toBeInstanceOf(
      ConcurrentUpdateError,
    );
  });

  test("成功時はunits/opened_remainingが一致する行だけを対象にupdateする", async () => {
    responseQueues.item_lots = [
      { data: { ...baseLot, units: 2 }, error: null }, // conditional update
      // syncItemAggregate reads
      { data: [{ units: 2, expiry_date: null, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.consumption_logs = [{ data: null, error: null }];

    await consumeLot({ lot: baseLot, item, deltaAmount: 1 });

    const eqCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "eq");
    expect(eqCalls).toContainEqual({ table: "item_lots", method: "eq", args: ["units", 3] });
    const isCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "is");
    expect(isCalls).toContainEqual({
      table: "item_lots",
      method: "is",
      args: ["opened_remaining", null],
    });
  });

  test("auto_reorder が有効で消費後にしきい値以下になると shopping_list_items へ自動追加する (#353)", async () => {
    responseQueues.item_lots = [
      { data: { ...baseLot, units: 0 }, error: null }, // conditional update
      { data: [{ units: 0, expiry_date: null, opened_remaining: null }], error: null }, // syncItemAggregate read
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate read
      { data: null, error: null }, // syncItemAggregate update
      // maybeAutoReorder read
      {
        data: {
          id: "item-1",
          user_id: "user-1",
          name: "牛乳",
          units: 0,
          auto_reorder: true,
          reorder_threshold: null,
        },
        error: null,
      },
    ];
    responseQueues.consumption_logs = [{ data: null, error: null }];
    responseQueues.shopping_list_items = [
      { data: null, error: null }, // dedup check: no existing planned row
      { data: { id: "shopping-new", updated_at: "2026-01-02T00:00:00Z" }, error: null }, // insert
    ];

    await consumeLot({ lot: { ...baseLot, units: 1 }, item, deltaAmount: 1 });

    const insertCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "insert",
    );
    expect(insertCall?.args[0]).toMatchObject({
      user_id: "user-1",
      name: "牛乳",
      desired_units: 1,
      linked_item_id: "item-1",
    });
  });

  test("auto_reorder が無効なアイテムは消費後も shopping_list_items へ追加しない", async () => {
    responseQueues.item_lots = [
      { data: { ...baseLot, units: 0 }, error: null },
      { data: [{ units: 0, expiry_date: null, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
      {
        data: {
          id: "item-1",
          user_id: "user-1",
          name: "牛乳",
          units: 0,
          auto_reorder: false,
          reorder_threshold: null,
        },
        error: null,
      },
    ];
    responseQueues.consumption_logs = [{ data: null, error: null }];

    await consumeLot({ lot: { ...baseLot, units: 1 }, item, deltaAmount: 1 });

    expect(callLog.some((c) => c.table === "shopping_list_items")).toBe(false);
  });

  test("consumption_logsのinsertが失敗しても例外にはせず_logInsertFailedで返す (#441)", async () => {
    responseQueues.item_lots = [
      { data: { ...baseLot, units: 2 }, error: null },
      { data: [{ units: 2, expiry_date: null, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.consumption_logs = [{ data: null, error: { message: "insert failed" } }];

    const result = await consumeLot({ lot: baseLot, item, deltaAmount: 1 });
    expect(result._logInsertFailed).toBe(true);
  });

  test("通常消費: 未開封ロットを1個分消費するとunitsが1だけデクリメントされる", async () => {
    // baseLot has units=3, content_amount=1 → consuming 1 whole unit should
    // simply decrement units by one, with opened_remaining staying null.
    responseQueues.item_lots = [
      { data: { ...baseLot, units: 2 }, error: null }, // conditional update
      { data: [{ units: 2, expiry_date: null, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.consumption_logs = [{ data: null, error: null }];

    const expected = computeConsumption(
      { units: baseLot.units, content_amount: 1, content_unit: "個", opened_remaining: null },
      1,
    );
    expect(expected.units_after).toBe(2);
    expect(expected.opened_remaining_after).toBeNull();

    await consumeLot({ lot: baseLot, item, deltaAmount: 1 });

    const updateCall = callLog.find((c) => c.table === "item_lots" && c.method === "update");
    expect(updateCall?.args[0]).toMatchObject({
      units: expected.units_after,
      opened_remaining: expected.opened_remaining_after,
    });

    const logInsert = callLog.find((c) => c.table === "consumption_logs" && c.method === "insert");
    expect(logInsert?.args[0]).toMatchObject({
      units_before: 3,
      units_after: 2,
      opened_remaining_before: null,
      opened_remaining_after: null,
    });
  });

  test("noteを渡すとconsumption_logs.noteに記録される (#418)", async () => {
    responseQueues.item_lots = [
      { data: { ...baseLot, units: 2 }, error: null },
      { data: [{ units: 2, expiry_date: null, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.consumption_logs = [{ data: null, error: null }];

    await consumeLot({ lot: baseLot, item, deltaAmount: 1, note: "料理で使用: カレーに使った" });

    const logInsert = callLog.find((c) => c.table === "consumption_logs" && c.method === "insert");
    expect(logInsert?.args[0]).toMatchObject({ note: "料理で使用: カレーに使った" });
  });

  test("noteを渡さない場合はnullとして記録される (#418)", async () => {
    responseQueues.item_lots = [
      { data: { ...baseLot, units: 2 }, error: null },
      { data: [{ units: 2, expiry_date: null, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.consumption_logs = [{ data: null, error: null }];

    await consumeLot({ lot: baseLot, item, deltaAmount: 1 });

    const logInsert = callLog.find((c) => c.table === "consumption_logs" && c.method === "insert");
    expect(logInsert?.args[0]).toMatchObject({ note: null });
  });

  test("開封中ロットのopened_remainingを跨いで消費すると新たな開封が発生しunits/opened_remainingが更新される", async () => {
    // Lot: 2 sealed-equivalent units, one already opened with 0.3 remaining
    // (content_amount = 1). Consuming 0.5 exceeds the currently-open
    // package's remainder, so it must break open the next sealed unit.
    const openLot = { ...baseLot, units: 2, opened_remaining: 0.3 };
    const openItem = { content_amount: 1, content_unit: "個" };

    const expected = computeConsumption(
      { units: openLot.units, content_amount: 1, content_unit: "個", opened_remaining: 0.3 },
      0.5,
    );
    // totalBefore = (2-1)*1 + 0.3 = 1.3; totalAfter = 0.8 → sealedUnits=0, openedAfter=0.8
    expect(expected.units_after).toBe(1);
    expect(expected.opened_remaining_after).toBeCloseTo(0.8);

    responseQueues.item_lots = [
      {
        data: {
          ...openLot,
          units: expected.units_after,
          opened_remaining: expected.opened_remaining_after,
        },
        error: null,
      },
      { data: [{ units: 1, expiry_date: null, opened_remaining: 0.8 }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.consumption_logs = [{ data: null, error: null }];

    await consumeLot({ lot: openLot, item: openItem, deltaAmount: 0.5 });

    const updateCall = callLog.find((c) => c.table === "item_lots" && c.method === "update");
    const updateArgs = updateCall?.args[0] as { units: number; opened_remaining: number };
    expect(updateArgs.units).toBe(1);
    expect(updateArgs.opened_remaining).toBeCloseTo(0.8);

    // Optimistic-concurrency guard must key off the pre-consumption
    // opened_remaining (0.3), not the post-consumption value.
    const eqCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "eq");
    expect(eqCalls).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["opened_remaining", 0.3],
    });
  });
});

describe("useConsumeLot", () => {
  test("在庫不足エラーはunknownErrorではなく専用メッセージを表示する (#832)", async () => {
    const toastSpy = mock(() => {});
    const { result } = renderHook(() => useConsumeLot(), { wrapper: makeWrapper(toastSpy) });

    // baseLot相当(units:3, content_amount:1) -> totalBefore is 3; requesting
    // 10 exceeds it, mirroring useConsumeItem's equivalent test.
    result.current.mutate({
      lot: {
        id: "lot-1",
        user_id: "user-1",
        item_id: "item-1",
        units: 3,
        opened_remaining: null,
        purchase_date: null,
        expiry_date: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
      item: { content_amount: 1, content_unit: "個" },
      deltaAmount: 10,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(toastSpy).toHaveBeenCalledWith(
      expect.stringMatching(/insufficientStockError|在庫が足りません|Not enough stock/),
      "error",
    );
    expect(toastSpy).not.toHaveBeenCalledWith(
      expect.stringMatching(/^(unknownError|An error occurred|エラーが発生しました)$/),
      "error",
    );
  });
});

describe("restoreLotConsumption", () => {
  // 消費の取り消し（#478, #713）: consumeLot が行った更新を、消費前の値へ戻す。

  test("consumption_logsの削除に失敗した場合はエラーを投げる (#1181)", async () => {
    responseQueues.item_lots = [
      { data: { id: "lot-1", units: 3, opened_remaining: null }, error: null },
    ];
    responseQueues.consumption_logs = [{ data: null, error: { message: "delete failed" } }];

    await expect(
      restoreLotConsumption({
        lotId: "lot-1",
        itemId: "item-1",
        unitsBefore: 3,
        openedRemainingBefore: null,
        unitsAfter: 0,
        openedRemainingAfter: null,
        logId: "log-1",
      }),
    ).rejects.toMatchObject({ message: "delete failed" });
  });

  test("ロットのunits/opened_remainingを消費前の値に戻し、対応するconsumption_logsを削除する", async () => {
    responseQueues.item_lots = [
      { data: { id: "lot-1", units: 3, opened_remaining: null }, error: null }, // conditional update
      { data: [{ units: 3, expiry_date: null, opened_remaining: null }], error: null }, // syncItemAggregate read
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate read
      { data: null, error: null }, // syncItemAggregate update
    ];

    await restoreLotConsumption({
      lotId: "lot-1",
      itemId: "item-1",
      unitsBefore: 3,
      openedRemainingBefore: null,
      unitsAfter: 0,
      openedRemainingAfter: null,
      logId: "log-1",
    });

    const lotUpdateCall = callLog.find((c) => c.table === "item_lots" && c.method === "update");
    expect(lotUpdateCall?.args[0]).toMatchObject({ units: 3, opened_remaining: null });
    const lotEqCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "eq");
    expect(lotEqCalls).toContainEqual({ table: "item_lots", method: "eq", args: ["id", "lot-1"] });
    // #762: undoは消費直後の状態(unitsAfter/openedRemainingAfter)と一致する行だけを対象にする。
    expect(lotEqCalls).toContainEqual({ table: "item_lots", method: "eq", args: ["units", 0] });
    const lotIsCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "is");
    expect(lotIsCalls).toContainEqual({
      table: "item_lots",
      method: "is",
      args: ["opened_remaining", null],
    });

    const logDeleteCall = callLog.find(
      (c) => c.table === "consumption_logs" && c.method === "delete",
    );
    expect(logDeleteCall).toBeDefined();
    const logEqCall = callLog.find(
      (c) => c.table === "consumption_logs" && c.method === "eq" && c.args[0] === "id",
    );
    expect(logEqCall?.args).toEqual(["id", "log-1"]);

    // アグリゲート再計算も走る（ロット単体だけでなくitems側の集計値も戻す）。
    const itemsUpdateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(itemsUpdateCall).toBeDefined();
  });

  test("開封中ロットのopened_remainingも消費前の値へ復元する", async () => {
    responseQueues.item_lots = [
      { data: { id: "lot-1", units: 2, opened_remaining: 0.2 }, error: null },
      { data: [{ units: 2, expiry_date: null, opened_remaining: 0.5 }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];

    await restoreLotConsumption({
      lotId: "lot-1",
      itemId: "item-1",
      unitsBefore: 2,
      openedRemainingBefore: 0.5,
      unitsAfter: 2,
      openedRemainingAfter: 0.2,
      logId: "log-1",
    });

    const lotUpdateCall = callLog.find((c) => c.table === "item_lots" && c.method === "update");
    expect(lotUpdateCall?.args[0]).toMatchObject({ units: 2, opened_remaining: 0.5 });
    const lotEqCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "eq");
    expect(lotEqCalls).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["opened_remaining", 0.2],
    });
  });

  test("開封中ロットのopened_atも消費前の値へ復元する（#752 セルフレビュー: 単にnow()で上書きされない）", async () => {
    // DBトリガー(item_lots_set_opened_at)はopened_remainingがnull->非nullに
    // 遷移する更新を「新規開封」とみなしopened_atをnow()にする。undoでも
    // まさにこの遷移(null -> 元のopened_remaining)が起きるため、呼び出し側が
    // opened_atを明示的に指定しない限りトリガーに元の開封日時を上書きされて
    // しまう。restoreLotConsumptionが実際にopened_atを更新payloadへ含めて
    // いることを確認する（トリガー自体の分岐ロジックはDB側でしか検証できない）。
    responseQueues.item_lots = [
      { data: { id: "lot-1", units: 2, opened_remaining: null }, error: null },
      {
        data: [
          { units: 2, expiry_date: null, opened_remaining: 0.5, opened_at: "2026-08-01T00:00:00Z" },
        ],
        error: null,
      },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];

    await restoreLotConsumption({
      lotId: "lot-1",
      itemId: "item-1",
      unitsBefore: 2,
      openedRemainingBefore: 0.5,
      openedAtBefore: "2026-08-01T00:00:00Z",
      unitsAfter: 2,
      openedRemainingAfter: null,
      logId: "log-1",
    });

    const lotUpdateCall = callLog.find((c) => c.table === "item_lots" && c.method === "update");
    expect(lotUpdateCall?.args[0]).toMatchObject({
      units: 2,
      opened_remaining: 0.5,
      opened_at: "2026-08-01T00:00:00Z",
    });
  });

  test("logIdがnullの場合はconsumption_logsのdeleteを呼ばない", async () => {
    responseQueues.item_lots = [
      { data: { id: "lot-1", units: 1, opened_remaining: null }, error: null },
      { data: [{ units: 1, expiry_date: null, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];

    await restoreLotConsumption({
      lotId: "lot-1",
      itemId: "item-1",
      unitsBefore: 1,
      openedRemainingBefore: null,
      unitsAfter: 0,
      openedRemainingAfter: null,
      logId: null,
    });

    expect(callLog.some((c) => c.table === "consumption_logs")).toBe(false);
  });

  test("item_lotsのupdateが失敗した場合はconsumption_logsの削除・アグリゲート再計算を行わずthrowする", async () => {
    responseQueues.item_lots = [{ data: null, error: { message: "update failed" } }];

    await expect(
      restoreLotConsumption({
        lotId: "lot-1",
        itemId: "item-1",
        unitsBefore: 1,
        openedRemainingBefore: null,
        unitsAfter: 0,
        openedRemainingAfter: null,
        logId: "log-1",
      }),
    ).rejects.toMatchObject({ message: "update failed" });

    expect(callLog.some((c) => c.table === "consumption_logs")).toBe(false);
    expect(callLog.some((c) => c.table === "items")).toBe(false);
  });

  test("ロットが消費直後の状態(unitsAfter/openedRemainingAfter)と一致しない場合は ConcurrentUpdateError を投げる (#762)", async () => {
    // 他のリクエストが既にロットを変更しているため、条件付きupdateが0行にマッチし
    // data が返らない。
    responseQueues.item_lots = [{ data: null, error: null }];

    await expect(
      restoreLotConsumption({
        lotId: "lot-1",
        itemId: "item-1",
        unitsBefore: 3,
        openedRemainingBefore: null,
        unitsAfter: 0,
        openedRemainingAfter: null,
        logId: "log-1",
      }),
    ).rejects.toBeInstanceOf(ConcurrentUpdateError);

    expect(callLog.some((c) => c.table === "consumption_logs")).toBe(false);
    expect(callLog.some((c) => c.table === "items")).toBe(false);
  });
});

describe("createLot", () => {
  test("必須フィールドのみ指定した場合、任意フィールドはnullで補完してinsertする", async () => {
    responseQueues.item_lots = [
      {
        data: {
          id: "lot-new",
          user_id: "user-1",
          item_id: "item-1",
          units: 2,
          opened_remaining: null,
          purchase_date: null,
          expiry_date: null,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        error: null,
      },
    ];

    const result = await createLot("user-1", "item-1", { units: 2 });

    const insertCall = callLog.find((c) => c.table === "item_lots" && c.method === "insert");
    expect(insertCall?.args[0]).toEqual({
      user_id: "user-1",
      item_id: "item-1",
      units: 2,
      purchased_units: 2,
      opened_remaining: null,
      unit_price: null,
      purchase_date: null,
      expiry_date: null,
      store_name: null,
    });
    expect(result.id).toBe("lot-new");
  });

  test("opened_remaining/purchase_date/expiry_dateを指定した場合はそのままinsertする", async () => {
    responseQueues.item_lots = [
      {
        data: {
          id: "lot-new",
          user_id: "user-1",
          item_id: "item-1",
          units: 1,
          opened_remaining: 0.5,
          purchase_date: "2026-01-01",
          expiry_date: "2026-02-01",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        error: null,
      },
    ];

    await createLot("user-1", "item-1", {
      units: 1,
      opened_remaining: 0.5,
      purchase_date: "2026-01-01",
      expiry_date: "2026-02-01",
    });

    const insertCall = callLog.find((c) => c.table === "item_lots" && c.method === "insert");
    expect(insertCall?.args[0]).toMatchObject({
      opened_remaining: 0.5,
      purchase_date: "2026-01-01",
      expiry_date: "2026-02-01",
    });
  });

  test("insertがエラーを返した場合はそのままthrowする", async () => {
    responseQueues.item_lots = [{ data: null, error: { message: "insert failed" } }];
    await expect(createLot("user-1", "item-1", { units: 1 })).rejects.toMatchObject({
      message: "insert failed",
    });
  });
});

describe("createLot — 前回の試行で作ったロットがある場合 (#1595)", () => {
  const lotId = "22222222-2222-4222-8222-222222222222";
  const created = {
    id: lotId,
    user_id: "user-1",
    item_id: "item-1",
    units: 1,
    opened_remaining: null,
    unit_price: null,
    purchase_date: null,
    expiry_date: null,
    store_name: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const duplicate = { data: null, error: { code: "23505", message: "duplicate key" } };
  const methods = () => callLog.filter((c) => c.table === "item_lots").map((c) => c.method);

  beforeEach(() => {
    callLog = [];
  });

  test("入力を直していれば、同じ ID で作り直して purchased_units も揃える", async () => {
    responseQueues.item_lots = [
      duplicate,
      { data: created, error: null },
      { data: [{ id: lotId }], error: null },
      { data: { ...created, units: 3, unit_price: 200 }, error: null },
    ];
    const lot = await createLot("user-1", "item-1", { units: 3, unit_price: 200 }, lotId);

    expect(lot).toMatchObject({ id: lotId, units: 3, unit_price: 200 });
    const inserts = callLog.filter((c) => c.method === "insert").map((c) => c.args[0]);
    expect(inserts.at(-1)).toMatchObject({
      id: lotId,
      units: 3,
      purchased_units: 3,
      unit_price: 200,
    });
    // 読んだ後に変わったロットは消さない
    expect(callLog).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["updated_at", created.updated_at],
    });
  });

  test("同じ入力なら、そのまま返す", async () => {
    responseQueues.item_lots = [duplicate, { data: created, error: null }];
    expect(await createLot("user-1", "item-1", { units: 1 }, lotId)).toMatchObject({ units: 1 });
    expect(methods()).not.toContain("delete");
  });

  test("作った後に消費や編集があったロットは変えない", async () => {
    const consumed = { ...created, units: 0, updated_at: "2026-01-02T00:00:00Z" };
    responseQueues.item_lots = [duplicate, { data: consumed, error: null }];
    expect(await createLot("user-1", "item-1", { units: 3 }, lotId)).toMatchObject({ units: 0 });
    expect(methods()).not.toContain("delete");
  });

  test("読んだ直後にほかの端末で変わったときも、作り直さない", async () => {
    responseQueues.item_lots = [
      duplicate,
      { data: created, error: null },
      { data: [], error: null },
    ];
    await createLot("user-1", "item-1", { units: 3 }, lotId);
    expect(methods().filter((m) => m === "insert")).toHaveLength(1);
  });
});

describe("useUpdateLot", () => {
  test("成功時、更新値をitem_lotsに反映しsyncItemAggregateでitemsも再集計する", async () => {
    responseQueues.item_lots = [
      {
        data: {
          id: "lot-1",
          user_id: "user-1",
          item_id: "item-1",
          units: 5,
          opened_remaining: null,
          purchase_date: null,
          expiry_date: "2026-03-01",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        error: null,
      }, // updateLot's .update().select().single()
      { data: [{ units: 5, expiry_date: "2026-03-01", opened_remaining: null }], error: null }, // syncItemAggregate lots read
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate item read
      { data: null, error: null }, // syncItemAggregate update
    ];

    const { result } = renderHook(() => useUpdateLot(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.mutateAsync({
        lotId: "lot-1",
        itemId: "item-1",
        values: { units: 5, expiry_date: "2026-03-01" },
        expected: { units: 3, opened_remaining: null },
      });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const updateCall = callLog.find((c) => c.table === "item_lots" && c.method === "update");
    expect(updateCall?.args[0]).toMatchObject({ units: 5, expiry_date: "2026-03-01" });

    const lotEqCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "eq");
    expect(lotEqCalls).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["id", "lot-1"],
    });
    // Optimistic concurrency guard (#825): the update is scoped to the
    // pre-edit units/opened_remaining snapshot, not just the lot id.
    expect(lotEqCalls).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["units", 3],
    });
    expect(lotEqCalls).toContainEqual({
      table: "item_lots",
      method: "eq",
      args: ["item_id", "item-1"],
    });

    // syncItemAggregate must run after the lot update so the item's
    // aggregate units/expiry stay in sync with the edited lot.
    const itemsUpdateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(itemsUpdateCall).toBeDefined();
    expect(itemsUpdateCall?.args[0]).toMatchObject({ units: 5, expiry_date: "2026-03-01" });
    expect(callLog).toContainEqual({
      table: "items",
      method: "eq",
      args: ["id", "item-1"],
    });
  });

  test("expectedのopened_remainingがnullのとき、is()で絞り込む", async () => {
    responseQueues.item_lots = [
      {
        data: {
          id: "lot-1",
          user_id: "user-1",
          item_id: "item-1",
          units: 5,
          opened_remaining: 200,
          purchase_date: null,
          expiry_date: null,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        error: null,
      },
      { data: [{ units: 5, expiry_date: null, opened_remaining: 200 }], error: null },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];

    const { result } = renderHook(() => useUpdateLot(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.mutateAsync({
        lotId: "lot-1",
        itemId: "item-1",
        values: { opened_remaining: 200 },
        expected: { units: 5, opened_remaining: null },
      });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const lotIsCalls = callLog.filter((c) => c.table === "item_lots" && c.method === "is");
    expect(lotIsCalls).toContainEqual({
      table: "item_lots",
      method: "is",
      args: ["opened_remaining", null],
    });
  });

  test("ロットが expected の units/opened_remaining と一致しない場合（別リクエストによる競合更新）、ConcurrentUpdateError を投げる (#825)", async () => {
    // No row matches the .eq("units", ...) / .is|eq("opened_remaining", ...)
    // guard, so maybeSingle() resolves to no data — simulating a lot that was
    // consumed elsewhere while this edit form was open.
    responseQueues.item_lots = [{ data: null, error: null }];

    const { result } = renderHook(() => useUpdateLot(), { wrapper: makeWrapper() });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          lotId: "lot-1",
          itemId: "item-1",
          values: { units: 5 },
          expected: { units: 3, opened_remaining: null },
        }),
      ).rejects.toBeInstanceOf(ConcurrentUpdateError);
    });

    const itemsUpdateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(itemsUpdateCall).toBeUndefined();
  });

  test("item_lotsのupdateがエラーを返した場合、syncItemAggregateは呼ばれずエラーになる", async () => {
    responseQueues.item_lots = [{ data: null, error: { message: "update failed" } }];

    const { result } = renderHook(() => useUpdateLot(), { wrapper: makeWrapper() });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          lotId: "lot-1",
          itemId: "item-1",
          values: { units: 1 },
          expected: { units: 3, opened_remaining: null },
        }),
      ).rejects.toMatchObject({ message: "update failed" });
    });

    const itemsUpdateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(itemsUpdateCall).toBeUndefined();
  });
});

// #824: EditItemPage uses this hook to back a units increase on a lot-less
// item with a real item_lots row, instead of writing units straight onto
// items (which would desync it from the lot-based consume flow).
describe("useCreateLot", () => {
  test("成功時、item_lotsへinsertしsyncItemAggregateでitemsも再集計する", async () => {
    responseQueues.item_lots = [
      {
        data: {
          id: "lot-new",
          user_id: "user-1",
          item_id: "item-1",
          units: 2,
          opened_remaining: null,
          purchase_date: null,
          expiry_date: null,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        error: null,
      }, // createLot's .insert().select().single()
      { data: [{ units: 2, expiry_date: null, opened_remaining: null }], error: null }, // syncItemAggregate lots read
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate item read
      { data: null, error: null }, // syncItemAggregate update
    ];

    const { result } = renderHook(() => useCreateLot(), { wrapper: makeWrapper() });

    await act(async () => {
      await result.current.mutateAsync({
        itemId: "item-1",
        values: { units: 2 },
      });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const insertCall = callLog.find((c) => c.table === "item_lots" && c.method === "insert");
    expect(insertCall?.args[0]).toMatchObject({ item_id: "item-1", units: 2 });

    // syncItemAggregate must run after the insert so the item's aggregate
    // units reflect the newly created lot instead of staying stale.
    const itemsUpdateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(itemsUpdateCall).toBeDefined();
    expect(itemsUpdateCall?.args[0]).toMatchObject({ units: 2 });
  });

  test("item_lotsへのinsertがエラーを返した場合、syncItemAggregateは呼ばれずエラーになりトーストを表示する", async () => {
    responseQueues.item_lots = [{ data: null, error: { message: "insert failed" } }];
    const toastSpy = mock(() => {});

    const { result } = renderHook(() => useCreateLot(), { wrapper: makeWrapper(toastSpy) });

    await act(async () => {
      await expect(
        result.current.mutateAsync({ itemId: "item-1", values: { units: 1 } }),
      ).rejects.toMatchObject({ message: "insert failed" });
    });

    const itemsUpdateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(itemsUpdateCall).toBeUndefined();
    expect(toastSpy).toHaveBeenCalled();
  });
});

describe("latestLotPurchaseDate (#1318)", () => {
  test("最も新しい購入日を返す（入力順に依存しない）", () => {
    expect(
      latestLotPurchaseDate([
        { purchase_date: "2026-11-20" },
        { purchase_date: "2026-12-07" },
        { purchase_date: "2026-12-01" },
      ]),
    ).toBe("2026-12-07");
  });

  test("購入日なしのロットが連続しても、日付のある直近の履歴までさかのぼる", () => {
    expect(
      latestLotPurchaseDate([
        { purchase_date: "2026-11-20" },
        { purchase_date: "2026-12-07" },
        { purchase_date: null },
        { purchase_date: undefined },
      ]),
    ).toBe("2026-12-07");
  });

  test("全ロットが購入日なし・ロットなしなら null", () => {
    expect(latestLotPurchaseDate([{ purchase_date: null }, {}])).toBeNull();
    expect(latestLotPurchaseDate([])).toBeNull();
  });
});

describe("syncItemAggregate", () => {
  test("uses effective expiries in mixed lots and excludes frozen opening reminders", async () => {
    responseQueues.item_lots = [
      {
        data: [
          {
            units: 1,
            opened_remaining: 0.5,
            opened_at: "2020-01-01T00:00:00Z",
            frozen_at: "2020-01-02T00:00:00Z",
            expiry_date: "2020-01-03",
            effective_expiry_date: "2020-02-01",
          },
          {
            units: 1,
            opened_remaining: null,
            opened_at: null,
            frozen_at: null,
            expiry_date: "2020-01-20",
            effective_expiry_date: "2020-01-20",
          },
          {
            units: 0,
            opened_remaining: null,
            opened_at: null,
            frozen_at: null,
            expiry_date: "2019-01-01",
            effective_expiry_date: "2019-01-01",
          },
        ],
        error: null,
      },
    ];
    responseQueues.items = [
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    await syncItemAggregate("item-1");
    expect(
      callLog.find((call) => call.table === "items" && call.method === "update")?.args[0],
    ).toMatchObject({ expiry_date: "2020-01-20", opened_at: null });
  });
  test("再購入したら items.purchase_date を最新の購入日へ更新する。購入日なしのロットは無視する (#1318)", async () => {
    responseQueues.item_lots = [
      {
        data: [
          { units: 0, expiry_date: null, opened_remaining: null, purchase_date: "2026-11-20" },
          { units: 1, expiry_date: null, opened_remaining: null, purchase_date: "2026-12-07" },
          { units: 1, expiry_date: null, opened_remaining: null, purchase_date: null },
        ],
        error: null,
      },
    ];
    responseQueues.items = [{ data: { content_amount: 1 }, error: null }];

    await syncItemAggregate("item-1");

    const updateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(updateCall?.args[0]).toMatchObject({ purchase_date: "2026-12-07" });
  });

  test("全ロットが購入日なしなら items.purchase_date を上書きしない (#1318)", async () => {
    responseQueues.item_lots = [
      {
        data: [{ units: 1, expiry_date: null, opened_remaining: null, purchase_date: null }],
        error: null,
      },
    ];
    responseQueues.items = [{ data: { content_amount: 1 }, error: null }];

    await syncItemAggregate("item-1");

    const updateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    const payload = updateCall?.args[0] as Record<string, unknown>;
    expect(payload.purchase_date).toBeUndefined();
  });

  test("購入日を消したときは items.purchase_date も空にし、ほかのロットの日付があれば使う (#1526)", async () => {
    const sync = async (dates: Array<string | null>) => {
      callLog.length = 0;
      responseQueues.item_lots = [
        {
          data: dates.map((purchase_date) => ({
            units: 1,
            expiry_date: null,
            opened_remaining: null,
            purchase_date,
          })),
          error: null,
        },
      ];
      responseQueues.items = [{ data: { content_amount: 1 }, error: null }];
      await syncItemAggregate("item-1", { clearPurchaseDate: true });
      const updateCall = callLog.find((c) => c.table === "items" && c.method === "update");
      return (updateCall?.args[0] as Record<string, unknown>).purchase_date;
    };

    expect(await sync([null])).toBeNull();
    expect(await sync([null, "2026-12-07"])).toBe("2026-12-07");
  });

  test("複数ロットが同時に開封中でも実残量の合計を正しく反映する (#438)", async () => {
    // Two lots both opened at once: lot A has 2 sealed-equivalent units with
    // 0.3 remaining in the open one, lot B has 1 unit with 0.7 remaining.
    // Previously opened_remaining reset to null and units summed raw
    // (2+1=3), over-reporting stock as 3 instead of the true total of 2.0.
    responseQueues.item_lots = [
      {
        data: [
          { units: 2, expiry_date: "2026-08-01", opened_remaining: 0.3 },
          { units: 1, expiry_date: "2026-08-05", opened_remaining: 0.7 },
        ],
        error: null,
      },
    ];
    responseQueues.items = [{ data: { content_amount: 1 }, error: null }];

    await syncItemAggregate("item-1");

    const updateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(updateCall?.args[0]).toMatchObject({
      units: 2,
      opened_remaining: null,
      expiry_date: "2026-08-01",
    });
  });

  test("単一ロットが開封中の場合は従来通りopened_remainingを保持する", async () => {
    responseQueues.item_lots = [
      {
        data: [
          { units: 3, expiry_date: "2026-08-01", opened_remaining: null },
          { units: 2, expiry_date: "2026-08-05", opened_remaining: 0.5 },
        ],
        error: null,
      },
    ];
    responseQueues.items = [{ data: { content_amount: 1 }, error: null }];

    await syncItemAggregate("item-1");

    const updateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(updateCall?.args[0]).toMatchObject({
      units: 5,
      opened_remaining: 0.5,
    });
  });

  test("複数の未開封ロットの合計値を正しく算出する", async () => {
    responseQueues.item_lots = [
      {
        data: [
          { units: 2, expiry_date: "2026-09-10", opened_remaining: null },
          { units: 3, expiry_date: "2026-08-20", opened_remaining: null },
          { units: 1, expiry_date: "2026-10-01", opened_remaining: null },
        ],
        error: null,
      },
    ];
    responseQueues.items = [{ data: { content_amount: 1 }, error: null }];

    await syncItemAggregate("item-1");

    const updateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(updateCall?.args[0]).toMatchObject({
      units: 6,
      opened_remaining: null,
      expiry_date: "2026-08-20",
    });
  });

  test("在庫が0のロット(units=0かつ未開封)は集計・期限日から除外する", async () => {
    // The depleted lot's stale expiry_date (which is earlier than the
    // remaining lot's) must not leak into the item's aggregate expiry_date,
    // otherwise a fully-consumed lot keeps the item showing up in the
    // expiry calendar even though it has no stock left.
    responseQueues.item_lots = [
      {
        data: [
          { units: 0, expiry_date: "2026-07-01", opened_remaining: null },
          { units: 2, expiry_date: "2026-09-01", opened_remaining: null },
        ],
        error: null,
      },
    ];
    responseQueues.items = [{ data: { content_amount: 1 }, error: null }];

    await syncItemAggregate("item-1");

    const updateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(updateCall?.args[0]).toMatchObject({
      units: 2,
      opened_remaining: null,
      expiry_date: "2026-09-01",
    });
  });

  test("全ロットが在庫0の場合、units=0・expiry_date=nullで更新する", async () => {
    responseQueues.item_lots = [
      {
        data: [
          { units: 0, expiry_date: "2026-07-01", opened_remaining: null },
          { units: 0, expiry_date: "2026-07-15", opened_remaining: null },
        ],
        error: null,
      },
    ];
    responseQueues.items = [{ data: { content_amount: 1 }, error: null }];

    await syncItemAggregate("item-1");

    const updateCall = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(updateCall?.args[0]).toMatchObject({
      units: 0,
      opened_remaining: null,
      expiry_date: null,
    });
  });
});

describe("consumeLot - 開封日", () => {
  const lot = {
    id: "lot-1",
    user_id: "user-1",
    item_id: "item-1",
    units: 2,
    opened_remaining: 100,
    opened_at: "2026-01-01T00:00:00Z",
    unit_price: null,
    purchase_date: null,
    expiry_date: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const milk = { content_amount: 1000, content_unit: "mL" } as Parameters<
    typeof consumeLot
  >[0]["item"];
  const updatePayload = async (deltaAmount: number) => {
    responseQueues.item_lots = [{ data: lot, error: null }];
    responseQueues.items = [{ data: { content_amount: 1000 }, error: null }];
    await consumeLot({ lot, item: milk, deltaAmount });
    return callLog.find((c) => c.table === "item_lots" && c.method === "update")?.args[0] as {
      opened_at?: string;
    };
  };

  test("開封中のパックを使い切って次を開けたら、開封日を今にする", async () => {
    const payload = await updatePayload(200);
    expect(payload).toMatchObject({ units: 1, opened_remaining: 900 });
    expect(Date.now() - Date.parse(payload.opened_at!)).toBeLessThan(10_000);
  });

  test("同じパックを使い続ける間は、開封日を変えない", async () => {
    expect(await updatePayload(50)).not.toHaveProperty("opened_at");
  });
});
