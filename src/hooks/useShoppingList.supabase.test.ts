import { beforeEach, describe, expect, mock, test } from "bun:test";

import type { ItemFormValues } from "@/types/item";

interface SupabaseResponse {
  data: unknown;
  error: unknown;
}

let callLog: Array<{ table: string; method: string; args: unknown[] }> = [];
const responseQueues: Record<string, SupabaseResponse[]> = {};

const defaultResponse: SupabaseResponse = { data: null, error: null };

/**
 * 購入確定冒頭の「前回の新規作成の続きか」チェック（items を `select("id")` で
 * 引くクエリ）。既定では該当なしを返し、各テストの items キューを消費させない。
 * 再開を試すテストだけ `resumableItemResponse` を差し替える。
 */
let resumableItemResponse: SupabaseResponse = defaultResponse;

const makeBuilder = (table: string) => {
  const builder: Record<string, unknown> = {};
  const ownCalls: Array<{ method: string; args: unknown[] }> = [];
  let resolved: SupabaseResponse | undefined;
  // レスポンスは終端呼び出し時に決める（クエリ内容で再開チェックを見分けるため）。
  const response = (): SupabaseResponse => {
    if (resolved) return resolved;
    const isResumeCheck =
      table === "items" &&
      ownCalls.some((c) => c.method === "select" && c.args[0] === "id") &&
      ownCalls.some((c) => c.method === "eq" && c.args[0] === "id");
    if (isResumeCheck) {
      resolved = resumableItemResponse;
    } else {
      const queue = responseQueues[table];
      resolved = queue && queue.length > 0 ? queue.shift()! : defaultResponse;
    }
    return resolved;
  };
  const chainMethod =
    (method: string) =>
    (...args: unknown[]) => {
      callLog.push({ table, method, args });
      ownCalls.push({ method, args });
      return builder;
    };

  Object.assign(builder, {
    select: chainMethod("select"),
    eq: chainMethod("eq"),
    in: chainMethod("in"),
    order: chainMethod("order"),
    range: chainMethod("range"),
    is: chainMethod("is"),
    not: chainMethod("not"),
    or: chainMethod("or"),
    limit: chainMethod("limit"),
    insert: chainMethod("insert"),
    update: chainMethod("update"),
    delete: chainMethod("delete"),
    upsert: chainMethod("upsert"),
    single: () => {
      callLog.push({ table, method: "single", args: [] });
      return Promise.resolve(response());
    },
    maybeSingle: () => {
      callLog.push({ table, method: "maybeSingle", args: [] });
      return Promise.resolve(response());
    },
    then: (resolve: (v: SupabaseResponse) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(response()).then(resolve, reject),
  });
  return builder;
};

const fromMock = mock((table: string) => makeBuilder(table));

const rpcMock = mock((_name: string, _args: unknown): Promise<SupabaseResponse> =>
  Promise.resolve(defaultResponse),
);

const getUserMock = mock(() => Promise.resolve({ data: { user: { id: "user-1" } } }));

mock.module("@/lib/supabase", () => ({
  supabase: { from: fromMock, rpc: rpcMock, auth: { getUser: getUserMock } },
}));

// requireOnline() は navigator.onLine を見るため、テスト環境ではオンライン扱いにしておく。
// ConcurrentUpdateError も useItemLots.ts (createLot/syncItemAggregate) が同モジュールから
// importするため、ここでスタブしておかないと新規アイテム作成のハッピーパスに到達した際に
// モジュール解決エラーになる (#732 の回帰テストで到達するまで気づいていなかった)。
mock.module("@/lib/requireOnline", () => ({
  OfflineError: class OfflineError extends Error {
    readonly isOffline = true;
  },
  ConcurrentUpdateError: class ConcurrentUpdateError extends Error {},
  requireOnline: () => undefined,
}));

const {
  addAlertToShoppingList,
  purchaseShoppingItem,
  requireAuthenticatedUser,
  restoreShoppingItem,
  upsertShoppingItem,
} = await import("@/hooks/useShoppingList");
const { ConcurrentUpdateError } = await import("@/lib/requireOnline");
const { purchaseItemIdFor, purchaseLotIdFor } = await import("@/lib/deterministicId");

const makeFormValues = (overrides: Partial<ItemFormValues> = {}): ItemFormValues => ({
  name: "テスト商品",
  barcode: "",
  category_id: null,
  storage_location_id: null,
  units: 1,
  content_amount: 1,
  content_unit: "個",
  opened_remaining: null,
  purchase_date: "",
  expiry_date: "",
  notes: "",
  image_path: "",
  ...overrides,
});

beforeEach(() => {
  callLog = [];
  rpcMock.mockClear();
  rpcMock.mockImplementation(() => Promise.resolve(defaultResponse));
  for (const key of Object.keys(responseQueues)) delete responseQueues[key];
  resumableItemResponse = defaultResponse;
});

describe("purchaseShoppingItem (#440: 未検査エラーによる重複作成の防止)", () => {
  test("バーコード一致アイテム検索(activeItem)がerrorを返すとthrowし、後続処理(ロット作成等)を実行しない", async () => {
    responseQueues.items = [{ data: null, error: { message: "network error" } }];

    await expect(
      purchaseShoppingItem({
        shoppingItemId: "shopping-1",
        itemValues: makeFormValues({ barcode: "123456" }),
      }),
    ).rejects.toBeTruthy();

    // items テーブルへの1回目の問い合わせ(activeItem検索)以降、ロット作成などは呼ばれない
    expect(callLog.filter((c) => c.table === "item_lots")).toHaveLength(0);
  });

  test("ソフトデリート済みアイテム検索(deletedItem)がerrorを返すとthrowする", async () => {
    responseQueues.items = [
      { data: null, error: null }, // activeItem: 見つからない
      { data: null, error: { message: "boom" } }, // deletedItem: エラー
    ];

    await expect(
      purchaseShoppingItem({
        shoppingItemId: "shopping-1",
        itemValues: makeFormValues({ barcode: "123456" }),
      }),
    ).rejects.toBeTruthy();
  });

  test("created_item_id 予約用の shoppingRow 検索がerrorを返すとthrowし、新規アイテムを作成しない", async () => {
    responseQueues.shopping_list_items = [{ data: null, error: { message: "boom" } }];

    await expect(
      purchaseShoppingItem({
        shoppingItemId: "shopping-1",
        itemValues: makeFormValues({ barcode: "" }),
      }),
    ).rejects.toBeTruthy();

    // items へのupsert(新規作成)は呼ばれていないはず
    expect(callLog.filter((c) => c.table === "items" && c.method === "insert")).toHaveLength(0);
  });

  test("既存ロット検索(existingLots)がerrorを返すとthrowし、ロットを二重作成しない", async () => {
    responseQueues.shopping_list_items = [
      { data: { created_item_id: null }, error: null }, // shoppingRow
      { data: null, error: null }, // reserve created_item_id update
    ];
    responseQueues.items = [
      { data: { id: "new-item-1" }, error: null }, // insert新規アイテム
    ];
    responseQueues.item_lots = [{ data: null, error: { message: "boom" } }]; // existingLots検索

    await expect(
      purchaseShoppingItem({
        shoppingItemId: "shopping-1",
        itemValues: makeFormValues({ barcode: "" }),
      }),
    ).rejects.toBeTruthy();

    // existingLots検索がエラーで止まるため、createLot(insert)は呼ばれていないはず
    const lotInserts = callLog.filter(
      (c) => c.table === "item_lots" && (c.method === "select" || c.method === "single"),
    );
    // select は existingLots検索の1回のみ (createLotのinsert→singleは呼ばれない)
    expect(lotInserts.filter((c) => c.method === "single")).toHaveLength(0);
  });

  test("新規アイテム作成時、expiry_type/minimum_stock/auto_reorder/reorder_threshold/pin位置がitemsのupsertに含まれる (#732)", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null }, error: null }, // shoppingRowForLink
      { data: { created_item_id: null }, error: null }, // shoppingRow
      { data: null, error: null }, // reserve created_item_id update
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "new-item-1" }, error: null }, // insert新規アイテム
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: [], error: null }, // existingLots検索(空 → createLotを実行)
      { data: { id: "lot-1" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregateのロット取得
    ];

    await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({
        expiry_type: "best_before",
        unit_price: 298,
        minimum_stock: 2,
        auto_reorder: true,
        reorder_threshold: 1,
        pin_x: 0.3,
        pin_y: 0.7,
      }),
    });

    const itemsInsert = callLog.find((c) => c.table === "items" && c.method === "insert");
    expect(itemsInsert?.args[0]).toMatchObject({
      expiry_type: "best_before",
      minimum_stock: 2,
      auto_reorder: true,
      reorder_threshold: 1,
      pin_x: 0.3,
      pin_y: 0.7,
    });

    const lotInsert = callLog.find((c) => c.table === "item_lots" && c.method === "insert");
    expect(lotInsert?.args[0]).toMatchObject({ unit_price: 298 });
  });

  test("linked_item_id一致のアクティブな既存アイテムに統合した場合、_stackedを立てて呼び出し側の画像上書きを防ぐ (#894)", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: "item-1", created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserveAndCreateLotのcreated_item_id予約update(#912)
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "item-1", image_path: "existing.jpg" }, error: null }, // linkedActiveItem
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: { id: "lot-1" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregateのロット取得
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ image_path: "new-photo.jpg" }),
    });

    expect(result._stacked).toBe(true);
    expect(result.image_path).toBe("existing.jpg");
    // linked_item_id一致経路では新規itemの作成(upsert)は発生しない
    expect(callLog.filter((c) => c.table === "items" && c.method === "insert")).toHaveLength(0);
  });

  test("送る前に行が消えていたら、確定した時点の紐づけ先へ加算する (#1561)", async () => {
    responseQueues.shopping_list_items = [
      { data: null, error: null }, // shoppingRowForLink: 行がない
      { data: null, error: null },
      { data: null, error: null },
    ];
    responseQueues.items = [
      { data: { id: "item-1", image_path: null }, error: null }, // linkedActiveItem
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.item_lots = [
      { data: { id: "lot-1" }, error: null },
      { data: [], error: null },
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues(),
      linkedItemId: "item-1",
    });

    expect(result).toMatchObject({ id: "item-1", _stacked: true });
    expect(callLog.filter((c) => c.table === "items" && c.method === "insert")).toHaveLength(0);
  });

  test("linked_item_idがソフトデリート済みアイテムを指す場合、復活させ_revivedを立てて呼び出し側の画像上書きを防ぐ (#894)", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: "item-2", created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserveAndCreateLotのcreated_item_id予約update(#912)
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: null, error: null }, // linkedActiveItem: 見つからない
      { data: { id: "item-2", image_path: "existing.jpg" }, error: null }, // linkedDeletedItem
      { data: { id: "item-2", image_path: "existing.jpg", deleted_at: null }, error: null }, // revive update
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: null, error: null }, // 復活時の旧ロットの残量クリア (#1389)
      { data: { id: "lot-1" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregateのロット取得
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ image_path: "new-photo.jpg" }),
    });

    expect(result._revived).toBe(true);
    expect(result.image_path).toBe("existing.jpg");

    // #1389: 購入ロットは残し、残量だけを新ロット作成より先にクリアする
    const methods = callLog
      .filter((c) => c.table === "item_lots")
      .map((c) => c.method)
      .filter((m) => m === "update" || m === "delete" || m === "insert");
    expect(methods).toEqual(["update", "insert"]);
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

  // #830: linked_item_id一致でアクティブアイテムへ統合するパスは、購入ダイアログが
  // 事前に既存値でプリフィルされているため（`applyMergeFields: true`）、フォーム
  // 入力のカテゴリ/保管場所/メモ等を items テーブルへ反映してよい。
  test("linked_item_id一致 + applyMergeFields:trueの場合、フォーム入力が items の update に含まれる", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: "item-1", created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserveAndCreateLotのcreated_item_id予約update(#912)
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "item-1", name: "牛乳" }, error: null }, // linkedActiveItem検索
      {
        data: { id: "item-1", name: "牛乳", category_id: "cat-1", notes: "スーパーで購入" },
        error: null,
      }, // マージ用update
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: { id: "lot-1" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregateのロット取得
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      applyMergeFields: true,
      itemValues: makeFormValues({
        barcode: "4901234567890",
        category_id: "cat-1",
        notes: "スーパーで購入",
        minimum_stock: 3,
        auto_reorder: true,
        reorder_threshold: 1,
        reorder_lead_days: 14,
        days_use_after_opening: 10,
        warranty_until: "2029-12-01",
        expiry_type: "use_by",
      }),
    });

    const mergeUpdate = callLog.find(
      (c) =>
        c.table === "items" &&
        c.method === "update" &&
        (c.args[0] as Record<string, unknown>).category_id === "cat-1",
    );
    expect(mergeUpdate?.args[0]).toMatchObject({
      barcode: "4901234567890", // #1545
      category_id: "cat-1",
      notes: "スーパーで購入",
      minimum_stock: 3,
      auto_reorder: true,
      reorder_threshold: 1,
      reorder_lead_days: 14,
      days_use_after_opening: 10,
      warranty_until: "2029-12-01",
      expiry_type: "use_by",
    });
    // 購入数量(units)や content_amount 等ロット固有の値は items 側の update に含めない
    expect(mergeUpdate?.args[0]).not.toHaveProperty("units");
    expect(mergeUpdate?.args[0]).not.toHaveProperty("content_amount");
    // マージパスでも呼び出し側の画像上書き防止フラグは立つ (#894)
    expect(result).toMatchObject({ id: "item-1", category_id: "cat-1", _stacked: true });
  });

  // #879セルフレビュー: applyMergeFieldsを立てずに呼ぶと(=購入ダイアログが
  // プリフィルされていない場合の実際の呼び出され方)、items側は一切updateされず
  // 既存のカテゴリ/保管場所/メモ等が保持される（フォームの空欄で上書きされない）。
  test("linked_item_id一致でもapplyMergeFields未指定なら items をupdateしない(既存値を保持)", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: "item-1", created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserveAndCreateLotのcreated_item_id予約update(#912)
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      {
        data: {
          id: "item-1",
          name: "牛乳",
          category_id: "existing-cat",
          storage_location_id: "existing-loc",
        },
        error: null,
      }, // linkedActiveItem検索
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: { id: "lot-1" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregateのロット取得
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      // ダイアログがプリフィルされていない実際のケースを模して、フォームは
      // 空欄のまま（category_id/storage_location_id指定なし）で呼ぶ。
      itemValues: makeFormValues({}),
    });

    // items へのupdateはsyncItemAggregate分(units/expiry_date等の集計)のみで、
    // category_id/storage_location_id等のマージフィールドを含むupdateは無いはず。
    const mergeUpdate = callLog.find(
      (c) =>
        c.table === "items" &&
        c.method === "update" &&
        "category_id" in (c.args[0] as Record<string, unknown>),
    );
    expect(mergeUpdate).toBeUndefined();
    // 既存値がそのまま(空欄で上書きされず)返る
    expect(result).toMatchObject({ id: "item-1", category_id: "existing-cat" });
  });

  // #879セルフレビュー: バーコード一致は購入完了時にしか対象が判明せずダイアログを
  // プリフィルできないため、フォーム入力を items へ反映すると空欄で既存値を消して
  // しまう(#879で発見されたデータ損失バグ)。items は一切updateしないことを検証する。
  test("バーコード一致でアクティブな既存アイテムへ統合する際、items をupdateせず既存値を保持する", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserveAndCreateLotのcreated_item_id予約update(#912)
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      {
        data: { id: "item-2", name: "洗剤", storage_location_id: "existing-loc" },
        error: null,
      }, // activeItem検索(barcode一致)
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: { id: "lot-2" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregateのロット取得
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      // ダイアログはプリフィルされない(barcode一致は購入完了時にしか判明しない)
      // ため、フォームは空欄のまま(storage_location_id指定なし)で呼ぶ。
      itemValues: makeFormValues({ barcode: "123456" }),
    });

    const mergeUpdate = callLog.find(
      (c) =>
        c.table === "items" &&
        c.method === "update" &&
        "storage_location_id" in (c.args[0] as Record<string, unknown>),
    );
    expect(mergeUpdate).toBeUndefined();
    expect(result).toMatchObject({
      id: "item-2",
      storage_location_id: "existing-loc",
      _stacked: true,
    });
  });
});

describe("purchaseShoppingItem (新規作成パスの途中失敗からの再開)", () => {
  test("アイテム作成・予約後、ロット作成前に失敗した購入を再送すると、バーコード付きでもロットを作る", async () => {
    const itemId = await purchaseItemIdFor("shopping-1");
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: itemId }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: itemId, name: "牛乳" }, error: null }, // 前回作成した行の update
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: [], error: null }, // 既存ロットなし
      { data: { id: "lot-1" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregateのロット取得
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ barcode: "4901234567894", units: 3 }),
    });

    const lotInsert = callLog.find((c) => c.table === "item_lots" && c.method === "insert");
    expect(lotInsert?.args[0]).toMatchObject({
      id: await purchaseLotIdFor("shopping-1", itemId),
      item_id: itemId,
      units: 3,
    });
    // 自分が作ったアイテムなので「既存への積み増し」扱いにしない（写真をアップロードできる）
    expect(result._stacked).toBeUndefined();
  });
});

describe("purchaseShoppingItem — 先に購入済みになった行 (#1596)", () => {
  const purchased = async (imagePath: string | null) => {
    const itemId = await purchaseItemIdFor("shopping-1");
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: itemId, status: "purchased" }, error: null },
    ];
    responseQueues.items = [
      { data: { id: itemId, notes: "B のメモ", image_path: imagePath }, error: null },
    ];
    return purchaseShoppingItem({ shoppingItemId: "shopping-1", itemValues: makeFormValues() });
  };

  test("アイテムもロットも書き換えず、写真の差し替えも受け付けない", async () => {
    const result = await purchased("h1/photo.webp");
    expect(result).toMatchObject({ notes: "B のメモ", _alreadyPurchased: true, _stacked: true });
    expect(callLog.filter((c) => ["insert", "update", "delete"].includes(c.method))).toEqual([]);
  });

  test("写真がまだなければ、応答だけ失われた購入の写真を付けられる", async () => {
    expect(await purchased(null)).toMatchObject({ _alreadyPurchased: true, _stacked: false });
  });
});

describe("purchaseShoppingItem (#912: 既存アイテム統合パスの冪等化)", () => {
  // markShoppingItemPurchased がネットワーク瞬断等で失敗すると shopping 行は
  // planned のまま残り、同じ購入操作がリトライされ得る。createLot 成功後に
  // 予約済みでも、決まった ID でロットを作るため二重にならない。作成済みのロットは、
  // createLot が最後の入力に揃える（#1595）。
  test("linked_item_id一致でcreated_item_idが既に対象アイテムへ予約済みでも、同じIDでロットを作り、予約はやり直さない", async () => {
    responseQueues.shopping_list_items = [
      // 直前の試行で createLot/syncItemAggregate まで成功済み
      // (created_item_id が既に linkedActiveItem を指している)
      { data: { linked_item_id: "item-1", created_item_id: "item-1" }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "item-1", image_path: "existing.jpg" }, error: null }, // linkedActiveItem
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ image_path: "new-photo.jpg" }),
    });

    expect(result._stacked).toBe(true);
    const lotInserts = callLog.filter((c) => c.table === "item_lots" && c.method === "insert");
    expect(lotInserts.map((c) => c.args[0])).toEqual([
      expect.objectContaining({ id: await purchaseLotIdFor("shopping-1", "item-1") }),
    ]);
    expect(
      callLog.filter((c) => c.table === "shopping_list_items" && c.method === "update"),
    ).toHaveLength(1);
  });

  test("バーコード一致でcreated_item_idが既に対象アイテムへ予約済みでも、同じIDでロットを作り、予約はやり直さない", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: "item-2" }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "item-2", barcode: "123456" }, error: null }, // activeItem検索(barcode一致)
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ barcode: "123456" }),
    });

    expect(result._stacked).toBe(true);
    const lotInserts = callLog.filter((c) => c.table === "item_lots" && c.method === "insert");
    expect(lotInserts.map((c) => c.args[0])).toEqual([
      expect.objectContaining({ id: await purchaseLotIdFor("shopping-1", "item-2") }),
    ]);
  });

  test("created_item_idが別アイテムを指す場合(初回購入)は、予約updateしてからcreateLotする", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: "item-3", created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserveAndCreateLotのcreated_item_id予約update
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "item-3", image_path: "existing.jpg" }, error: null }, // linkedActiveItem
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: { id: "lot-3" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregateのロット取得
    ];

    await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({}),
    });

    const reserveUpdate = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "update",
    );
    expect(reserveUpdate?.args[0]).toMatchObject({ created_item_id: "item-3" });
    expect(callLog.filter((c) => c.table === "item_lots" && c.method === "insert")).toHaveLength(1);
  });

  // createLot が失敗した場合に created_item_id の予約だけが残ってしまうと、
  // リトライ時に「予約済み＝ロット作成済み」と誤判定して createLot が永久に
  // スキップされ、対象アイテムにロットが1件も作られなくなる(サイレントな
  // 在庫欠落)。createLot を予約updateより先に実行することで、createLotが
  // 失敗した場合は予約updateが呼ばれず、リトライ時に再度createLotが
  // 試みられることを検証する。
  test("createLotが失敗した場合、created_item_idの予約updateは呼ばれない(リトライ時のロット欠落防止)", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: "item-4", created_item_id: null }, error: null }, // shoppingRowForLink
    ];
    responseQueues.items = [
      { data: { id: "item-4", image_path: "existing.jpg" }, error: null }, // linkedActiveItem
    ];
    responseQueues.item_lots = [
      { data: null, error: new Error("network error") }, // createLot insert
    ];

    await expect(
      purchaseShoppingItem({
        shoppingItemId: "shopping-1",
        itemValues: makeFormValues({}),
      }),
    ).rejects.toThrow("network error");

    expect(
      callLog.filter((c) => c.table === "shopping_list_items" && c.method === "update"),
    ).toHaveLength(0);
  });
});

describe("upsertShoppingItem (#766: 同名の同時追加による重複行の防止)", () => {
  test("client側の重複チェック後にDB側でユニーク制約違反(23505)が起きた場合、既存行への統合にリトライする", async () => {
    responseQueues.shopping_list_items = [
      { data: [], error: null }, // 1回目のplannedRows検索: この時点では重複なし(競合相手がまだcommitしていない)
      {
        data: null,
        error: { code: "23505", message: "duplicate key value violates unique constraint" },
      }, // 最終upsert: 競合相手が先にinsertし、DB制約違反
      {
        data: [
          {
            id: "row-existing",
            user_id: "user-1",
            name: "牛乳",
            desired_units: 1,
            note: null,
            linked_item_id: null,
            status: "planned",
            purchased_at: null,
            created_item_id: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        error: null,
      }, // リトライ後のplannedRows検索: 競合相手の行が見えるようになっている
      { data: { id: "row-existing", desired_units: 2 }, error: null }, // 統合のupdate
    ];

    const result = await upsertShoppingItem({ name: "牛乳", desired_units: 1 });

    expect(result).toMatchObject({ id: "row-existing", desired_units: 2 });
    const updateCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "update",
    );
    expect(updateCall?.args[0]).toMatchObject({ desired_units: 2 });
  });

  test("品名の変更先がすでにリストにあれば、重複と分かるエラーにする (#1547)", async () => {
    responseQueues.shopping_list_items = [
      { data: null, error: { code: "23505", message: "duplicate key value" } },
    ];
    await expect(
      upsertShoppingItem({ id: "row-1", name: "卵", linked_item_id: null }),
    ).rejects.toMatchObject({ name: "DuplicateShoppingNameError" });
  });

  test("23505以外のエラーはリトライせずそのままthrowする", async () => {
    responseQueues.shopping_list_items = [
      { data: [], error: null }, // plannedRows検索: 重複なし
      { data: null, error: { code: "42501", message: "permission denied" } }, // 最終upsert: 無関係なエラー
    ];

    await expect(upsertShoppingItem({ name: "牛乳" })).rejects.toBeTruthy();

    // リトライ(2回目のplannedRows検索)は行われていないはず(plannedRows検索は
    // status="planned" の eq() を伴うのが目印。upsert 自体の select() と区別する)
    const plannedSearches = callLog.filter(
      (c) =>
        c.table === "shopping_list_items" &&
        c.method === "eq" &&
        c.args[0] === "status" &&
        c.args[1] === "planned",
    );
    expect(plannedSearches).toHaveLength(1);
  });
});

describe("upsertShoppingItem (#952: 重複統合の並行更新でのロストアップデート防止)", () => {
  const duplicateRow = (units: number) => ({
    id: "row-existing",
    user_id: "user-1",
    name: "牛乳",
    desired_units: units,
    note: null,
    linked_item_id: null,
    status: "planned",
    purchased_at: null,
    created_item_id: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  });

  test("並行マージで desired_units が読み取り時から変わっていた場合、最新値を再取得して増分を計算し直しリトライする", async () => {
    responseQueues.shopping_list_items = [
      { data: [duplicateRow(1)], error: null }, // plannedRows検索: desired_units=1の重複行を発見
      { data: null, error: null }, // 1回目のupdate: desired_units=1条件が0件ヒット(並行マージで既に変わっていた)
      { data: duplicateRow(3), error: null }, // 再取得: 別の並行マージで既にdesired_units=3になっている
      { data: { ...duplicateRow(4) }, error: null }, // 2回目のupdate(desired_units=3基準): 成功
    ];

    const result = await upsertShoppingItem({ name: "牛乳", desired_units: 1 });

    expect(result).toMatchObject({ id: "row-existing", desired_units: 4 });
    const updateCalls = callLog.filter(
      (c) => c.table === "shopping_list_items" && c.method === "update",
    );
    expect(updateCalls).toHaveLength(2);
    // 1回目は古い値(1)を基準に、2回目は再取得した最新値(3)を基準に増分している
    expect(updateCalls[0]?.args[0]).toMatchObject({ desired_units: 2 });
    expect(updateCalls[1]?.args[0]).toMatchObject({ desired_units: 4 });
    // どちらのupdateも直前に読んだdesired_unitsを楽観ロック条件にしている
    const eqCalls = callLog.filter(
      (c) =>
        c.table === "shopping_list_items" && c.method === "eq" && c.args[0] === "desired_units",
    );
    expect(eqCalls.map((c) => c.args[1])).toEqual([1, 3]);
  });

  test("再試行の上限を超えて競合が続く場合はエラーになる", async () => {
    responseQueues.shopping_list_items = [
      { data: [duplicateRow(1)], error: null }, // plannedRows検索
      { data: null, error: null }, // 1回目update: 失敗
      { data: duplicateRow(2), error: null }, // 再取得1
      { data: null, error: null }, // 2回目update: 失敗
      { data: duplicateRow(3), error: null }, // 再取得2
      { data: null, error: null }, // 3回目update: 失敗(上限到達)
      { data: duplicateRow(4), error: null }, // 再取得3
    ];

    await expect(upsertShoppingItem({ name: "牛乳", desired_units: 1 })).rejects.toBeInstanceOf(
      ConcurrentUpdateError,
    );
  });
});

describe("upsertShoppingItem (#619: インライン編集での linked_item_id 消失の防止)", () => {
  test("編集時に linked_item_id を渡さない場合、既存行の値を取得して保持する", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: "item-9" }, error: null }, // 既存値の取得(maybeSingle)
      { data: { id: "row-1", linked_item_id: "item-9" }, error: null }, // upsert結果
    ];

    await upsertShoppingItem({ id: "row-1", name: "牛乳", desired_units: 2, note: null });

    const upsertCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "update",
    );
    expect(upsertCall?.args[0]).toMatchObject({ linked_item_id: "item-9" });
  });

  test("編集時に linked_item_id が明示的に渡された場合はその値で上書きする", async () => {
    responseQueues.shopping_list_items = [
      { data: { id: "row-1", linked_item_id: "item-2" }, error: null }, // upsert結果
    ];

    await upsertShoppingItem({ id: "row-1", name: "牛乳", linked_item_id: "item-2" });

    // 既存値の取得(maybeSingle)は呼ばれない
    expect(
      callLog.filter((c) => c.table === "shopping_list_items" && c.method === "maybeSingle"),
    ).toHaveLength(0);
    const upsertCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "update",
    );
    expect(upsertCall?.args[0]).toMatchObject({ linked_item_id: "item-2" });
  });

  test("編集時に linked_item_id が明示的に null の場合はクリアする", async () => {
    responseQueues.shopping_list_items = [
      { data: { id: "row-1", linked_item_id: null }, error: null },
    ];

    await upsertShoppingItem({ id: "row-1", name: "牛乳", linked_item_id: null });

    const upsertCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "update",
    );
    expect(upsertCall?.args[0]).toMatchObject({ linked_item_id: null });
  });

  test("新規追加時（idなし）は既存値取得を行わず渡された linked_item_id をそのまま使う", async () => {
    responseQueues.shopping_list_items = [
      { data: [], error: null }, // 重複チェック(plannedRows)
      { data: { id: "row-new", linked_item_id: "item-5" }, error: null }, // upsert結果
    ];

    await upsertShoppingItem({ name: "牛乳", linked_item_id: "item-5" });

    const insertCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "insert",
    );
    expect(insertCall?.args[0]).toMatchObject({ user_id: "user-1", linked_item_id: "item-5" });
  });

  test("編集時（idあり）は user_id を送らず UPDATE する (#1177)", async () => {
    responseQueues.shopping_list_items = [
      { data: { id: "row-1", linked_item_id: null }, error: null },
    ];

    await upsertShoppingItem({ id: "row-1", name: "牛乳", linked_item_id: null });

    const updateCall = callLog.find(
      (c) => c.table === "shopping_list_items" && c.method === "update",
    );
    expect(updateCall?.args[0]).not.toHaveProperty("user_id");
    expect(callLog.some((c) => c.table === "shopping_list_items" && c.method === "upsert")).toBe(
      false,
    );
  });
});

describe("restoreShoppingItem (#1384)", () => {
  const deleted = {
    id: "shop-1",
    user_id: "user-2",
    name: "牛乳",
    desired_units: 2,
    note: null,
    linked_item_id: "item-milk",
    auto_added: true,
    status: "planned" as const,
    purchased_at: null,
    created_item_id: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };

  test("another member restores by ID without sending creator or stale row fields", async () => {
    await restoreShoppingItem(deleted);
    expect(rpcMock).toHaveBeenCalledWith("restore_shopping_item", { p_id: deleted.id });
    expect(callLog).toEqual([]);
  });

  test("tampered creator and auto-added fields are never sent to the server", async () => {
    await restoreShoppingItem({ ...deleted, user_id: "spoofed", auto_added: false });
    expect(rpcMock).toHaveBeenCalledWith("restore_shopping_item", { p_id: deleted.id });
    expect(rpcMock.mock.calls[0]?.[1]).toEqual({ p_id: deleted.id });
  });

  test("restore permission errors propagate to the undo caller", async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: "denied" } });
    await expect(restoreShoppingItem(deleted)).rejects.toThrow("denied");
  });
});

describe("purchaseShoppingItem (新規アイテム作成パスの RLS 違反防止)", () => {
  test("items を作成してから created_item_id を予約する（作成前の予約は RLS で拒否されるため）", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserve created_item_id update
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "new-item-1" }, error: null }, // insert新規アイテム
      { data: { content_amount: 1 }, error: null }, // syncItemAggregate content_amount
      { data: null, error: null }, // syncItemAggregate update
    ];
    responseQueues.item_lots = [
      { data: [], error: null }, // existingLots検索
      { data: { id: "lot-1" }, error: null }, // createLot insert
      { data: [], error: null }, // syncItemAggregateのロット取得
    ];

    await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ barcode: "" }),
    });

    const insertIndex = callLog.findIndex((c) => c.table === "items" && c.method === "insert");
    const reserveIndex = callLog.findIndex(
      (c) =>
        c.table === "shopping_list_items" &&
        c.method === "update" &&
        typeof c.args[0] === "object" &&
        c.args[0] !== null &&
        "created_item_id" in c.args[0] &&
        !("status" in c.args[0]), // markShoppingItemPurchased の update は除く
    );
    expect(insertIndex).toBeGreaterThanOrEqual(0);
    expect(reserveIndex).toBeGreaterThan(insertIndex);
  });

  test("created_item_id の予約に失敗してもリトライは同じ ID で作成し、アイテムを二重作成しない", async () => {
    const rlsError = {
      code: "42501",
      message: 'new row violates row-level security policy for table "shopping_list_items"',
    };
    const attempt = async () => {
      responseQueues.shopping_list_items = [
        { data: { linked_item_id: null, created_item_id: null }, error: null }, // shoppingRowForLink
        { data: null, error: rlsError }, // reserve created_item_id update
      ];
      responseQueues.items = [{ data: { id: "x" }, error: null }]; // insert新規アイテム
      await expect(
        purchaseShoppingItem({
          shoppingItemId: "shopping-1",
          itemValues: makeFormValues({ barcode: "" }),
        }),
      ).rejects.toBe(rlsError);
    };

    await attempt();
    await attempt();

    const insertIds = callLog
      .filter((c) => c.table === "items" && c.method === "insert")
      .map((c) => (c.args[0] as { id: string }).id);
    expect(insertIds).toHaveLength(2);
    expect(insertIds[0]).toBe(insertIds[1]);
    expect(callLog.some((c) => c.table === "item_lots")).toBe(false);
  });

  test("予約済み(リトライ)なら予約 update を再実行せず、同じ ID の行を user_id なしで update する (#1397)", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: "reserved-1" }, error: null },
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "reserved-1" }, error: null }, // update（既存行）
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.item_lots = [
      { data: [{ id: "lot-1" }], error: null }, // existingLots（作成済み → createLot しない）
      { data: [], error: null },
    ];

    await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ barcode: "" }),
    });

    const itemsUpdate = callLog.find((c) => c.table === "items" && c.method === "update");
    expect(itemsUpdate?.args[0]).toMatchObject({ name: "テスト商品" });
    expect(itemsUpdate?.args[0]).not.toHaveProperty("user_id");
    expect(
      callLog.some((c) => c.table === "items" && c.method === "eq" && c.args[1] === "reserved-1"),
    ).toBe(true);
    expect(callLog.some((c) => c.table === "items" && c.method === "insert")).toBe(false);
    const reserveUpdates = callLog.filter(
      (c) =>
        c.table === "shopping_list_items" &&
        c.method === "update" &&
        typeof c.args[0] === "object" &&
        c.args[0] !== null &&
        "created_item_id" in c.args[0] &&
        !("status" in c.args[0]), // markShoppingItemPurchased の update は除く
    );
    expect(reserveUpdates).toHaveLength(0);
  });

  test("前回アイテム作成後・予約前に失敗していたら、バーコードが一致しても新規作成の続きから再開する", async () => {
    resumableItemResponse = { data: { id: "derived" }, error: null };
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserve created_item_id update
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "derived" }, error: null }, // update（同じ ID の既存行）
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.item_lots = [
      { data: [{ id: "lot-1" }], error: null }, // existingLots（前回作成済み → createLot しない）
      { data: [], error: null },
    ];

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ barcode: "4901234567890" }),
    });

    // バーコード一致検索をしていない（スタック扱いにならない）
    expect(
      callLog.some((c) => c.table === "items" && c.method === "eq" && c.args[0] === "barcode"),
    ).toBe(false);
    expect(result).not.toHaveProperty("_stacked");
    // ロットは二重作成しない
    expect(callLog.some((c) => c.table === "item_lots" && c.method === "insert")).toBe(false);
    // 予約は今回書く
    expect(
      callLog.some(
        (c) =>
          c.table === "shopping_list_items" &&
          c.method === "update" &&
          typeof c.args[0] === "object" &&
          c.args[0] !== null &&
          "created_item_id" in c.args[0] &&
          !("status" in c.args[0]),
      ),
    ).toBe(true);
  });
});

describe("purchaseShoppingItem (#1397: 別の世帯メンバーが購入確定の続きを実行できる)", () => {
  const itemsWrites = () =>
    callLog.filter((c) => c.table === "items" && (c.method === "insert" || c.method === "update"));

  test("再開パスでは items を user_id なしの update で書き、upsert / insert しない", async () => {
    resumableItemResponse = { data: { id: "derived" }, error: null };
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserve created_item_id update
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "derived" }, error: null }, // update（既存行）
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.item_lots = [
      { data: [{ id: "lot-1" }], error: null },
      { data: [], error: null },
    ];

    await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ name: "牛乳" }),
    });

    const [firstWrite] = itemsWrites();
    expect(firstWrite?.method).toBe("update");
    expect(firstWrite?.args[0]).toMatchObject({ name: "牛乳" });
    expect(firstWrite?.args[0]).not.toHaveProperty("user_id");
    expect(callLog.some((c) => c.table === "items" && c.method === "upsert")).toBe(false);
    expect(callLog.some((c) => c.table === "items" && c.method === "insert")).toBe(false);
  });

  test("予約済みでも行が見つからなければ、user_id 付きで insert する", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: "reserved-1" }, error: null },
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: null, error: null }, // update（該当行なし）
      { data: { id: "reserved-1" }, error: null }, // insert
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.item_lots = [
      { data: [], error: null },
      { data: { id: "lot-1" }, error: null },
      { data: [], error: null },
    ];

    await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ barcode: "" }),
    });

    const insert = callLog.find((c) => c.table === "items" && c.method === "insert");
    expect(insert?.args[0]).toMatchObject({ id: "reserved-1", user_id: "user-1" });
  });

  test("insert が一意制約違反（同時に確定された）なら、user_id なしの update に切り替える", async () => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserve created_item_id update
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: null, error: { code: "23505", message: "duplicate key" } }, // insert
      { data: { id: "derived" }, error: null }, // update
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    responseQueues.item_lots = [
      { data: [{ id: "lot-1" }], error: null },
      { data: [], error: null },
    ];

    await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues({ barcode: "" }),
    });

    const writes = itemsWrites();
    expect(writes[0]?.method).toBe("insert");
    expect(writes[1]?.method).toBe("update");
    expect(writes[1]?.args[0]).not.toHaveProperty("user_id");
  });

  test("insert の一意制約違反以外のエラーはそのまま投げる", async () => {
    const rlsError = { code: "42501", message: "permission denied" };
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: null, created_item_id: null }, error: null },
    ];
    responseQueues.items = [{ data: null, error: rlsError }];

    await expect(
      purchaseShoppingItem({
        shoppingItemId: "shopping-1",
        itemValues: makeFormValues({ barcode: "" }),
      }),
    ).rejects.toBe(rlsError);
    expect(callLog.some((c) => c.table === "items" && c.method === "update")).toBe(false);
  });
});

describe("purchaseShoppingItem (#1404: 既存アイテムへの統合でロットを二重に作らない)", () => {
  const setupLinkedPurchase = (lotResponses: SupabaseResponse[]) => {
    responseQueues.shopping_list_items = [
      { data: { linked_item_id: "item-1", created_item_id: null }, error: null }, // shoppingRowForLink
      { data: null, error: null }, // reserve created_item_id update
      { data: null, error: null }, // markShoppingItemPurchased
    ];
    responseQueues.items = [
      { data: { id: "item-1", name: "牛乳" }, error: null }, // linkedActiveItem
      { data: { content_amount: 1 }, error: null },
      { data: null, error: null },
    ];
    // 最後は syncItemAggregate のロット取得
    responseQueues.item_lots = [...lotResponses, { data: [], error: null }];
  };

  test("統合先へのロットは、買い物行とアイテムから決まる ID で insert する", async () => {
    setupLinkedPurchase([{ data: { id: "lot-1" }, error: null }]);

    await purchaseShoppingItem({ shoppingItemId: "shopping-1", itemValues: makeFormValues() });

    const lotInsert = callLog.find((c) => c.table === "item_lots" && c.method === "insert");
    expect(lotInsert?.args[0]).toMatchObject({
      id: await purchaseLotIdFor("shopping-1", "item-1"),
      item_id: "item-1",
    });
  });

  test("再送で同じ ID のロットが既にあれば（23505）新しく作らず、購入確定を続ける", async () => {
    setupLinkedPurchase([
      { data: null, error: { code: "23505", message: "duplicate key" } }, // insert
      { data: { id: "lot-existing" }, error: null }, // 既存ロットの読み直し
    ]);

    const result = await purchaseShoppingItem({
      shoppingItemId: "shopping-1",
      itemValues: makeFormValues(),
    });

    expect(result).toMatchObject({ id: "item-1", _stacked: true });
    expect(callLog.filter((c) => c.table === "item_lots" && c.method === "insert")).toHaveLength(1);
    // 既存ロットを ID で読み直している
    const lotId = await purchaseLotIdFor("shopping-1", "item-1");
    expect(
      callLog.some((c) => c.table === "item_lots" && c.method === "eq" && c.args[1] === lotId),
    ).toBe(true);
  });
});

describe("requireAuthenticatedUser (#1398: 通信失敗をログイン切れと扱わない)", () => {
  test("ユーザーがいればそのまま返す", async () => {
    await expect(requireAuthenticatedUser()).resolves.toEqual({ id: "user-1" });
  });

  test("getUser が AuthRetryableFetchError を返したら、そのエラーを投げる", async () => {
    const fetchError = new Error("Failed to fetch");
    fetchError.name = "AuthRetryableFetchError";
    getUserMock.mockImplementationOnce(
      () => Promise.resolve({ data: { user: null }, error: fetchError }) as never,
    );
    await expect(requireAuthenticatedUser()).rejects.toBe(fetchError);
  });

  test("通信失敗以外でユーザーがいなければ Not authenticated を投げる", async () => {
    const missing = new Error("Auth session missing!");
    missing.name = "AuthSessionMissingError";
    getUserMock.mockImplementationOnce(
      () => Promise.resolve({ data: { user: null }, error: missing }) as never,
    );
    await expect(requireAuthenticatedUser()).rejects.toThrow("Not authenticated");
  });

  test("purchaseShoppingItem も通信失敗をそのまま投げる（オフラインキューへ振り分けられる）", async () => {
    const fetchError = new Error("Failed to fetch");
    fetchError.name = "AuthRetryableFetchError";
    getUserMock.mockImplementationOnce(
      () => Promise.resolve({ data: { user: null }, error: fetchError }) as never,
    );
    await expect(
      purchaseShoppingItem({
        shoppingItemId: "shopping-1",
        itemValues: makeFormValues(),
      }),
    ).rejects.toBe(fetchError);
  });
});

describe("addAlertToShoppingList", () => {
  test("応答が失われて再送されても、追加済みの行の希望数を増やさない", async () => {
    const row = { id: "s1", name: "牛乳", linked_item_id: "item-1", desired_units: 1 };
    responseQueues.shopping_list_items = [{ data: row, error: null }];

    const result = await addAlertToShoppingList({ name: "牛乳", linked_item_id: "item-1" });

    expect(result).toEqual(row);
    expect(callLog.some((c) => ["insert", "update"].includes(c.method))).toBe(false);
  });
});
