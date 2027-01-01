import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { createElement, type ReactNode } from "react";

import type { Item } from "@/types/item";

interface SupabaseResponse {
  data: unknown;
  error: unknown;
  count?: number | null;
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
    gt: chainMethod("gt"),
    gte: chainMethod("gte"),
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

const rpcMock = mock((name: string, args?: unknown) => {
  callLog.push({ table: `rpc:${name}`, method: "rpc", args: [args] });
  const queue = responseQueues[`rpc:${name}`];
  const response = queue && queue.length > 0 ? queue.shift()! : defaultResponse;
  return Promise.resolve(response);
});

const storageRemoveMock = mock((paths: string[]) => {
  callLog.push({ table: "storage:item-images", method: "remove", args: [paths] });
  return Promise.resolve({ data: null, error: null });
});

mock.module("@/lib/supabase", () => ({
  supabase: {
    from: fromMock,
    auth: { getUser: getUserMock },
    rpc: rpcMock,
    storage: { from: () => ({ remove: storageRemoveMock }) },
  },
}));

const {
  fetchItem,
  tryStackToActiveItem,
  createItem,
  escapeOrFilterValue,
  escapeIlikeWildcards,
  bulkConsumeItems,
  bulkSoftDeleteItems,
  bulkUpdateItems,
  useBulkItemAction,
  useItems,
  useItemsWithExpiry,
  countRecentExpiredWaste,
  deleteItemPermanently,
  restoreItem,
  useDeleteItemPermanently,
} = await import("@/hooks/useItems");
const { ToastContext } = await import("@/lib/toast-context");

const makeWrapper = (qc: QueryClient) => {
  const stubToast = { toasts: [], toast: () => {}, dismiss: () => {} };
  return ({ children }: { children: ReactNode }) =>
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(ToastContext, { value: stubToast }, children),
    );
};

const makeItem = (overrides: Partial<Item> = {}): Item => ({
  id: "item-1",
  user_id: "user-1",
  name: "Test Item",
  barcode: "123456",
  category_id: null,
  storage_location_id: null,
  units: 1,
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

beforeEach(() => {
  callLog = [];
  for (const key of Object.keys(responseQueues)) delete responseQueues[key];
  storageRemoveMock.mockClear();
});

describe("fetchItem", () => {
  test("deleted_at IS NULL でフィルタする (#439: ソフトデリート済みアイテムへの直アクセス防止)", async () => {
    responseQueues.items = [{ data: makeItem(), error: null }];
    await fetchItem("item-1");

    const isCall = callLog.find((c) => c.table === "items" && c.method === "is");
    expect(isCall?.args).toEqual(["deleted_at", null]);
  });

  test("該当行がない(ソフトデリート済み等)場合はエラーをthrowする", async () => {
    responseQueues.items = [{ data: null, error: { message: "no rows", code: "PGRST116" } }];
    await expect(fetchItem("item-1")).rejects.toBeTruthy();
  });
});

describe("useItemsWithExpiry", () => {
  test("units > 0 でフィルタし、使い切り済みアイテムをカレンダーの走査対象から除外する (#707)", async () => {
    responseQueues.items = [{ data: [], error: null }];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const { result } = renderHook(() => useItemsWithExpiry(), { wrapper: makeWrapper(qc) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const gtCall = callLog.find((c) => c.table === "items" && c.method === "gt");
    expect(gtCall?.args).toEqual(["units", 0]);

    // ダッシュボード側の hideEmpty / 期限切れ件数集計と同じ基準（units > 0 かつ
    // deleted_at is null かつ expiry_date が設定済み）に揃っていることも確認する
    const isCall = callLog.find((c) => c.table === "items" && c.method === "is");
    expect(isCall?.args).toEqual(["deleted_at", null]);
    const notCall = callLog.find((c) => c.table === "items" && c.method === "not");
    expect(notCall?.args).toEqual(["expiry_date", "is", null]);
  });
});

describe("tryStackToActiveItem", () => {
  test("最終再取得でerrorが返るとthrowする (#442: onSuccess内での未処理例外を防止)", async () => {
    responseQueues.items = [
      { data: makeItem(), error: null }, // 1st call: find matching active item
      { data: null, error: { message: "boom" } }, // 2nd call: refetch after createLot
    ];
    responseQueues.item_lots = [
      { data: { id: "lot-1" }, error: null }, // createLot insert
      { data: [{ units: 1, expiry_date: null, opened_remaining: null }], error: null }, // syncItemAggregate select
    ];

    await expect(
      tryStackToActiveItem("123456", { name: "Test", units: 1 }, "user-1"),
    ).rejects.toBeTruthy();
  });

  test("入力された保証期限をアイテムに保存し、未入力なら変更しない (#1465)", async () => {
    const run = async (warranty_until: string) => {
      callLog = [];
      responseQueues.items = Array.from({ length: 6 }, () => ({ data: makeItem(), error: null }));
      responseQueues.item_lots = [
        { data: { id: "lot-1" }, error: null },
        { data: [{ units: 1, expiry_date: null, opened_remaining: null }], error: null },
      ];
      await tryStackToActiveItem("123456", { name: "Test", units: 1, warranty_until }, "user-1");
      return callLog
        .filter((c) => c.table === "items" && c.method === "update")
        .filter((c) => "warranty_until" in (c.args[0] as object))
        .map((c) => c.args[0]);
    };

    expect(await run("2028-12-31")).toEqual([{ warranty_until: "2028-12-31" }]);
    expect(await run("")).toEqual([]);
  });

  test("マッチするアイテムがなければnullを返す", async () => {
    responseQueues.items = [{ data: null, error: null }];
    const result = await tryStackToActiveItem("000000", { name: "Test", units: 1 }, "user-1");
    expect(result).toBeNull();
  });
});

describe("bulkConsumeItems", () => {
  test("consumption_logs記録・ロット削除・在庫リセットを単一トランザクションのRPCに委譲する (#743)", async () => {
    responseQueues["rpc:bulk_consume_items"] = [{ data: null, error: null }];

    await bulkConsumeItems(["item-1", "item-2"]);

    const rpcCall = callLog.find((c) => c.table === "rpc:bulk_consume_items");
    expect(rpcCall?.args[0]).toEqual({ p_item_ids: ["item-1", "item-2"] });

    // ロット/在庫の読み書きはすべてRPC内のトランザクションで完結し、クライアント側の
    // 個別 delete/update 呼び出しは発生しない（#743: 途中失敗時の不整合を防止）。
    expect(callLog.find((c) => c.table === "item_lots" && c.method === "delete")).toBeUndefined();
    expect(callLog.find((c) => c.table === "items" && c.method === "update")).toBeUndefined();
  });

  test("RPCがエラーを返した場合はthrowする", async () => {
    responseQueues["rpc:bulk_consume_items"] = [{ data: null, error: { message: "boom" } }];
    await expect(bulkConsumeItems(["item-1"])).rejects.toBeTruthy();
  });

  test("空配列の場合はRPCを呼ばない", async () => {
    await bulkConsumeItems([]);
    expect(callLog.find((c) => c.table === "rpc:bulk_consume_items")).toBeUndefined();
  });

  test("全消費後、auto_reorder が有効なアイテムは shopping_list_items へ自動追加する (#353)", async () => {
    responseQueues["rpc:bulk_consume_items"] = [{ data: null, error: null }];
    responseQueues.items = [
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
    responseQueues.shopping_list_items = [
      { data: null, error: null }, // dedup check
      { data: null, error: null }, // insert
    ];

    await bulkConsumeItems(["item-1"]);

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
});

describe("bulkUpdateItems / bulkSoftDeleteItems (#1314)", () => {
  const makeIds = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);
  const inCalls = () =>
    callLog
      .filter((c) => c.table === "items" && c.method === "in")
      .map((c) => c.args[1] as string[]);

  test("bulkUpdateItems は大量IDを分割して複数リクエストに分ける", async () => {
    await bulkUpdateItems(makeIds(250), { category_id: "cat-1" });

    const chunks = inCalls();
    expect(chunks.map((c) => c.length)).toEqual([100, 100, 50]);
    expect(chunks.flat()).toEqual(makeIds(250));
  });

  test("保管場所の一括変更は、場所が変わる行のピンだけを消す (#1523)", async () => {
    const itemCalls = (method: string) =>
      callLog.filter((c) => c.table === "items" && c.method === method).map((c) => c.args);

    await bulkUpdateItems(["id-1"], { storage_location_id: "loc-2" });
    expect(itemCalls("update")[0]?.[0]).toMatchObject({
      storage_location_id: "loc-2",
      pin_x: null,
      pin_y: null,
    });
    expect(itemCalls("or")).toEqual([
      ["storage_location_id.is.null,storage_location_id.neq.loc-2"],
    ]);
    expect(itemCalls("update")[1]?.[0]).not.toHaveProperty("pin_x");

    callLog = [];
    await bulkUpdateItems(["id-1"], { storage_location_id: null });
    expect(itemCalls("not")).toEqual([["storage_location_id", "is", null]]);

    callLog = [];
    await bulkUpdateItems(["id-1"], { category_id: "cat-1" });
    expect(itemCalls("update")).toHaveLength(1);
    expect(itemCalls("update")[0]?.[0]).not.toHaveProperty("pin_x");
  });

  test("bulkSoftDeleteItems は大量IDを分割して複数リクエストに分ける", async () => {
    await bulkSoftDeleteItems(makeIds(101));

    expect(inCalls().map((c) => c.length)).toEqual([100, 1]);
  });

  test("途中のチャンクが失敗したら以降のチャンクは実行せずthrowする", async () => {
    responseQueues["items"] = [{ data: null, error: { message: "boom" } }];
    await expect(bulkSoftDeleteItems(makeIds(150))).rejects.toBeTruthy();
    expect(inCalls().length).toBe(1);
  });

  test("空配列の場合はリクエストしない", async () => {
    await bulkUpdateItems([], { category_id: "cat-1" });
    await bulkSoftDeleteItems([]);
    expect(callLog.length).toBe(0);
  });
});

describe("useBulkItemAction", () => {
  test("consume成功時にconsumption-logs-allのキャッシュも無効化する (#668)", async () => {
    responseQueues.item_lots = [
      { data: [{ id: "lot-1", item_id: "item-1", units: 2, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: [{ id: "item-1", content_amount: 1, content_unit: "個" }], error: null },
    ];
    responseQueues.consumption_logs = [{ data: null, error: null }];

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = mock(() => Promise.resolve());
    qc.invalidateQueries = invalidateSpy as unknown as typeof qc.invalidateQueries;

    const { result } = renderHook(() => useBulkItemAction(), { wrapper: makeWrapper(qc) });
    result.current.mutate({ action: "consume", ids: ["item-1"] });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: unknown[] }).queryKey,
    );
    expect(invalidatedKeys).toContainEqual(["consumption-logs-all"]);
  });

  test("consume成功時に消費したアイテムの詳細履歴タブ(consumption-logs)キャッシュも無効化する (#805)", async () => {
    responseQueues.item_lots = [
      { data: [{ id: "lot-1", item_id: "item-1", units: 2, opened_remaining: null }], error: null },
    ];
    responseQueues.items = [
      { data: [{ id: "item-1", content_amount: 1, content_unit: "個" }], error: null },
    ];
    responseQueues.consumption_logs = [{ data: null, error: null }];

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = mock(() => Promise.resolve());
    qc.invalidateQueries = invalidateSpy as unknown as typeof qc.invalidateQueries;

    const { result } = renderHook(() => useBulkItemAction(), { wrapper: makeWrapper(qc) });
    result.current.mutate({ action: "consume", ids: ["item-1"] });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: unknown[] }).queryKey,
    );
    expect(invalidatedKeys).toContainEqual(["consumption-logs", "item-1"]);
  });

  test("consume以外のactionではconsumption-logsの個別キャッシュを無効化しない", async () => {
    responseQueues.items = [{ data: null, error: null }];

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = mock(() => Promise.resolve());
    qc.invalidateQueries = invalidateSpy as unknown as typeof qc.invalidateQueries;

    const { result } = renderHook(() => useBulkItemAction(), { wrapper: makeWrapper(qc) });
    result.current.mutate({ action: "updateCategory", ids: ["item-1"], targetId: "cat-1" });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: unknown[] }).queryKey,
    );
    expect(invalidatedKeys).not.toContainEqual(["consumption-logs", "item-1"]);
  });
});

describe("createItem", () => {
  test("forceNew=true の場合、stack判定・revive判定を両方スキップして常に新規INSERTする (#484)", async () => {
    responseQueues.items = [{ data: makeItem({ id: "item-new" }), error: null }]; // insert().select().single()
    responseQueues.item_lots = [
      { data: { id: "lot-1" }, error: null }, // createLot insert
    ];

    const result = await createItem({
      values: { name: "Test", units: 1, barcode: "123456" },
      forceNew: true,
    });

    expect(result.id).toBe("item-new");
    expect(result._stacked).toBeUndefined();
    expect(result._revived).toBeUndefined();

    // Only one "items" query should occur: the direct insert. No stack/revive lookups (which use
    // select/eq/is/not/limit/maybeSingle) should have been issued beforehand.
    const itemsCalls = callLog.filter((c) => c.table === "items");
    expect(itemsCalls.some((c) => c.method === "not")).toBe(false);
    expect(itemsCalls.some((c) => c.method === "maybeSingle")).toBe(false);
    expect(itemsCalls.some((c) => c.method === "insert")).toBe(true);
  });

  test("forceNew=false かつスタック・復活対象がなければ新規INSERTする", async () => {
    responseQueues.items = [
      { data: null, error: null }, // tryStackToActiveItem: no active match
      { data: null, error: null }, // tryReviveItem: no soft-deleted match
      { data: makeItem({ id: "item-new-2" }), error: null }, // insert().select().single()
    ];
    responseQueues.item_lots = [{ data: { id: "lot-2" }, error: null }];

    const result = await createItem({
      values: { name: "Test", units: 1, barcode: "999999" },
      forceNew: false,
    });

    expect(result.id).toBe("item-new-2");
  });
});

describe("createItem — ソフトデリート済みアイテムの復活 (#1208)", () => {
  test("復活時は購入履歴を残して旧ロットの残量だけをクリアする", async () => {
    responseQueues.items = [
      { data: null, error: null }, // tryStackToActiveItem: no active match
      { data: makeItem({ id: "item-old", deleted_at: "2026-01-01T00:00:00Z" }), error: null }, // tryReviveItem: soft-deleted match
      { data: makeItem({ id: "item-old", deleted_at: null }), error: null }, // revive update
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: null, error: null }, // 旧ロットの残量クリア
      { data: { id: "lot-new" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregate lots
    ];

    const result = await createItem({
      values: { name: "Test", units: 1, barcode: "123456" },
    });

    expect(result._revived).toBe(true);
    const lotMethods = callLog
      .filter((c) => c.table === "item_lots")
      .map((c) => c.method)
      .filter((m) => m === "update" || m === "delete" || m === "insert");
    expect(lotMethods).toEqual(["update", "insert"]);
    expect(callLog.find((c) => c.table === "item_lots" && c.method === "update")?.args[0]).toEqual({
      units: 0,
      opened_remaining: null,
    });
    const reviveUpdate = callLog.find(
      (c) =>
        c.table === "items" &&
        c.method === "update" &&
        (c.args[0] as Record<string, unknown>).deleted_at === null,
    );
    expect(reviveUpdate?.args[0]).toMatchObject({ deleted_at: null, deletion_reason: null });
  });
});

describe("useItems の検索", () => {
  test("かなと読みを区別せず手元で絞り込み、検索語が変わっても再取得しない", async () => {
    responseQueues["items"] = [
      {
        data: [
          makeItem({ id: "milk", name: "北海道牛乳" }),
          makeItem({ id: "curry", name: "バーモントカレー" }),
        ],
        error: null,
      },
    ];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, rerender } = renderHook(({ search }) => useItems({ search }), {
      wrapper: makeWrapper(qc),
      initialProps: { search: "ぎゅうにゅう" as string | undefined },
    });
    const ids = () => result.current.data?.map((item) => item.id);

    await waitFor(() => expect(ids()).toEqual(["milk"]));
    rerender({ search: "かれー" });
    expect(ids()).toEqual(["curry"]);
    rerender({ search: undefined });
    expect(ids()).toEqual(["milk", "curry"]);
    expect(callLog.filter((c) => c.table === "items" && c.method === "select")).toHaveLength(1);
  });
});

describe("escapeOrFilterValue", () => {
  test("ダブルクォートやバックスラッシュはエスケープされる", () => {
    expect(escapeOrFilterValue('a"b\\c')).toBe('a\\"b\\\\c');
  });
});

describe("escapeIlikeWildcards", () => {
  test("%, _, \\ をILIKEのリテラル文字としてエスケープする", () => {
    expect(escapeIlikeWildcards("A%B_C\\D")).toBe("A\\%B\\_C\\\\D");
  });

  test("ワイルドカードを含まない文字列はそのまま", () => {
    expect(escapeIlikeWildcards("牛乳")).toBe("牛乳");
  });
});

describe("countRecentExpiredWaste (#735)", () => {
  test("バーコードと名前の両方を渡すとバーコード一致 or 名前一致(大文字小文字区別なし)で問い合わせる", async () => {
    responseQueues.items = [{ data: null, error: null, count: 3 }];

    const count = await countRecentExpiredWaste({ name: "牛乳", barcode: "123456" });

    expect(count).toBe(3);
    const orCall = callLog.find((c) => c.table === "items" && c.method === "or");
    expect(orCall?.args[0]).toBe('name.ilike."牛乳",barcode.eq."123456"');
    const deletionReasonCall = callLog.find((c) => c.table === "items" && c.method === "eq");
    expect(deletionReasonCall?.args).toEqual(["deletion_reason", "expired_waste"]);
  });

  test("バーコードのみの場合は名前条件を含めない", async () => {
    responseQueues.items = [{ data: null, error: null, count: 1 }];

    await countRecentExpiredWaste({ barcode: "123456" });

    const orCall = callLog.find((c) => c.table === "items" && c.method === "or");
    expect(orCall?.args[0]).toBe('barcode.eq."123456"');
  });

  test("名前・バーコードどちらも空なら問い合わせずに0を返す", async () => {
    const count = await countRecentExpiredWaste({ name: "  ", barcode: null });

    expect(count).toBe(0);
    expect(callLog.filter((c) => c.table === "items")).toHaveLength(0);
  });

  test("名前に %/_ を含む場合はILIKEワイルドカードとして解釈されないようエスケープする (#745)", async () => {
    responseQueues.items = [{ data: null, error: null, count: 0 }];

    await countRecentExpiredWaste({ name: "A%B_C" });

    const orCall = callLog.find((c) => c.table === "items" && c.method === "or");
    // escapeIlikeWildcards escapes %/_ with a single backslash for the ILIKE
    // pattern language, and escapeOrFilterValue then escapes that backslash
    // again for the .or() filter-value quoting — so the wire value carries a
    // doubled backslash before each escaped wildcard character.
    expect(orCall?.args[0]).toBe('name.ilike."A\\\\%B\\\\_C"');
  });

  test("countがnullの場合は0を返す", async () => {
    responseQueues.items = [{ data: null, error: null, count: null }];

    const count = await countRecentExpiredWaste({ name: "牛乳" });
    expect(count).toBe(0);
  });

  test("エラーの場合はthrowする", async () => {
    responseQueues.items = [{ data: null, error: { message: "boom" } }];

    await expect(countRecentExpiredWaste({ name: "牛乳" })).rejects.toBeTruthy();
  });
});

describe("deleteItemPermanently (#1099)", () => {
  test("items行を削除する。item_lots/consumption_logsはFK ON DELETE CASCADEのため個別に削除しない", async () => {
    responseQueues.items = [{ data: null, error: null }];

    await deleteItemPermanently({ id: "item-1", imagePath: null });

    const deleteCall = callLog.find((c) => c.table === "items" && c.method === "delete");
    expect(deleteCall).toBeTruthy();
    const eqCall = callLog.find((c) => c.table === "items" && c.method === "eq");
    expect(eqCall?.args).toEqual(["id", "item-1"]);

    expect(callLog.find((c) => c.table === "item_lots")).toBeUndefined();
    expect(callLog.find((c) => c.table === "consumption_logs")).toBeUndefined();
  });

  test("imagePathが指定されていればStorageから画像も削除する", async () => {
    responseQueues.items = [{ data: null, error: null }];

    await deleteItemPermanently({ id: "item-1", imagePath: "user-1/item-1.webp" });

    expect(storageRemoveMock).toHaveBeenCalledWith(["user-1/item-1.webp"]);
  });

  test("purging an item also cleans up receipt and warranty photos", async () => {
    responseQueues.items = [{ data: null, error: null }];
    await deleteItemPermanently({
      id: "item-1",
      receiptPath: "household/receipt.png",
      warrantyPath: "household/warranty.png",
    });
    expect(storageRemoveMock).toHaveBeenCalledWith(["household/receipt.png"]);
    expect(storageRemoveMock).toHaveBeenCalledWith(["household/warranty.png"]);
  });

  test("imagePathが未指定/nullならStorageを呼ばない", async () => {
    responseQueues.items = [{ data: null, error: null }];

    await deleteItemPermanently({ id: "item-1" });
    await deleteItemPermanently({ id: "item-1", imagePath: null });

    expect(storageRemoveMock).not.toHaveBeenCalled();
  });

  test("items行の削除がエラーの場合はthrowし、画像削除は呼ばれない（不整合を残さない）", async () => {
    responseQueues.items = [{ data: null, error: { message: "boom" } }];

    await expect(
      deleteItemPermanently({ id: "item-1", imagePath: "user-1/item-1.webp" }),
    ).rejects.toBeTruthy();

    expect(storageRemoveMock).not.toHaveBeenCalled();
  });
});

describe("useDeleteItemPermanently (#1099)", () => {
  test("成功時にitems一覧とアーカイブ一覧(deleted)のキャッシュを無効化する", async () => {
    responseQueues.items = [{ data: null, error: null }];

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = mock(() => Promise.resolve());
    qc.invalidateQueries = invalidateSpy as unknown as typeof qc.invalidateQueries;

    const { result } = renderHook(() => useDeleteItemPermanently(), { wrapper: makeWrapper(qc) });
    result.current.mutate({ id: "item-1", imagePath: null });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: unknown[] }).queryKey,
    );
    expect(invalidatedKeys).toContainEqual(["items"]);
    expect(invalidatedKeys).toContainEqual(["items", "deleted"]);
  });

  test("cascade 削除される関連データ(レシピ・間取り配置・ロット・消費ログ)のキャッシュも無効化する (#1251)", async () => {
    responseQueues.items = [{ data: null, error: null }];

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = mock(() => Promise.resolve());
    qc.invalidateQueries = invalidateSpy as unknown as typeof qc.invalidateQueries;

    const { result } = renderHook(() => useDeleteItemPermanently(), { wrapper: makeWrapper(qc) });
    result.current.mutate({ id: "item-1", imagePath: null });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const invalidatedKeys = invalidateSpy.mock.calls.map(
      (call) => (call[0] as { queryKey: unknown[] }).queryKey,
    );
    expect(invalidatedKeys).toContainEqual(["recipes"]);
    expect(invalidatedKeys).toContainEqual(["floor-plan-placements"]);
    expect(invalidatedKeys).toContainEqual(["item-lots"]);
    expect(invalidatedKeys).toContainEqual(["consumption-logs"]);
    expect(invalidatedKeys).toContainEqual(["consumption-logs-all"]);
  });

  test("失敗時はキャッシュを無効化しない", async () => {
    responseQueues.items = [{ data: null, error: { message: "boom" } }];

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = mock(() => Promise.resolve());
    qc.invalidateQueries = invalidateSpy as unknown as typeof qc.invalidateQueries;

    const { result } = renderHook(() => useDeleteItemPermanently(), { wrapper: makeWrapper(qc) });
    result.current.mutate({ id: "item-1", imagePath: null });

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(invalidateSpy).not.toHaveBeenCalled();
  });
});

describe("restoreItem (#1252)", () => {
  test("復元時は deleted_at と一緒に deletion_reason もクリアする", async () => {
    responseQueues.items = [{ data: null, error: null }];

    await restoreItem("item-1");

    const update = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(update?.args[0]).toMatchObject({ deleted_at: null, deletion_reason: null });
  });
});

describe("createItem — 失敗後の再試行", () => {
  const registrationId = "11111111-1111-4111-8111-111111111111";

  test("登録の ID をアイテムに使い、作成済みなら続きから登録して二重に作らない", async () => {
    responseQueues.items = [
      { data: null, error: { code: "23505", message: "duplicate key" } }, // 前回の試行で作成済み
      { data: null, error: null }, // 直した入力で更新
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate
      { data: null, error: null },
      { data: makeItem({ id: registrationId }), error: null }, // fetchItem
    ];
    responseQueues.item_lots = [
      { data: { id: "lot-1" }, error: null },
      { data: null, error: null },
      { data: [], error: null },
    ];

    const result = await createItem({
      values: { name: "牛乳", units: 3 },
      forceNew: true,
      registrationId,
    });

    expect(result.id).toBe(registrationId);
    const inserts = (table: string) =>
      callLog.filter((c) => c.table === table && c.method === "insert").map((c) => c.args[0]);
    expect(inserts("items")).toEqual([expect.objectContaining({ id: registrationId })]);
    expect(inserts("item_lots")).toEqual([
      expect.objectContaining({ item_id: registrationId, units: 3 }),
    ]);
    // 同じ登録なら、ロットの ID も毎回同じになる
    const lotId = (inserts("item_lots")[0] as { id: string }).id;
    callLog = [];
    responseQueues.items = [{ data: makeItem({ id: registrationId }), error: null }];
    responseQueues.item_lots = [{ data: { id: lotId }, error: null }];
    await createItem({ values: { name: "牛乳", units: 3 }, forceNew: true, registrationId });
    expect(inserts("item_lots")).toEqual([expect.objectContaining({ id: lotId })]);
  });

  test("重複以外の失敗では、続きとして扱わない", async () => {
    responseQueues.items = [{ data: null, error: { code: "23514", message: "check" } }];
    await expect(
      createItem({ values: { name: "牛乳", units: 1 }, forceNew: true, registrationId }),
    ).rejects.toMatchObject({ code: "23514" });
    expect(callLog.some((c) => c.table === "item_lots")).toBe(false);
  });
});
