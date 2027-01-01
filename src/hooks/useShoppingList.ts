import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { createLot, LOTS_KEY, reviveSoftDeletedItem, syncItemAggregate } from "@/hooks/useItemLots";
import {
  normalizeCreateValues,
  normalizeUpdateValues,
  saveEnteredWarranty,
} from "@/hooks/useItems";
import { PURCHASE_HISTORY_KEY } from "@/hooks/usePurchaseHistory";
import { barcodeVariants } from "@/lib/barcode";
import { purchaseItemIdFor, purchaseLotIdFor } from "@/lib/deterministicId";
import { ConcurrentUpdateError, OfflineError, requireOnline } from "@/lib/requireOnline";
import { findDuplicatePlannedItem } from "@/lib/shoppingDuplicates";
import { supabase } from "@/lib/supabase";
import {
  classifySaveError,
  getErrorDetail,
  isNetworkFetchError,
  type SaveErrorKind,
} from "@/lib/supabaseErrors";
import { fetchAllPages } from "@/lib/supabasePagination";
import { useToast } from "@/lib/toast-context";
import type { Item, ItemFormValues } from "@/types/item";
import type {
  PurchaseInput,
  ShoppingItem,
  ShoppingStatus,
  UpsertShoppingItemInput,
} from "@/types/shopping";

export const QUERY_KEY = "shopping";

/**
 * ログイン中のユーザーを返す。`getUser()` は通信失敗でも `user: null` を返すため、
 * そのときは「ログイン切れ」ではなく通信エラーとして投げ、オフラインキューに
 * 振り分けられるようにする（#1398）。
 */
export const requireAuthenticatedUser = async () => {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (user) return user;
  if (isNetworkFetchError(error)) throw error;
  throw new Error("Not authenticated");
};

export const useShoppingList = (
  status: ShoppingStatus = "planned",
  options?: { enabled?: boolean },
) => {
  return useQuery<ShoppingItem[]>({
    queryKey: [QUERY_KEY, status],
    queryFn: async () => {
      await requireAuthenticatedUser();

      // #1320: 1 回の select だと PostgREST の 1000 行上限で購入済み履歴が欠落する。
      return fetchAllPages(async (from, to) => {
        const { data, error } = await supabase
          .from("shopping_list_items")
          .select("*")
          .eq("status", status)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to);
        if (error) throw new Error(error.message);
        return (data ?? []) as ShoppingItem[];
      });
    },
    staleTime: 30_000,
    enabled: options?.enabled,
  });
};

export { findDuplicatePlannedItem } from "@/lib/shoppingDuplicates";

/** #952: desired_units の加算マージで楽観的排他制御が競合し続けた場合に
 *  諦めるまでの最大試行回数。 */
const MAX_MERGE_ATTEMPTS = 3;

/**
 * 新規追加時の重複防止チェック: 同一 linked_item_id、または同名（前後空白を無視し
 * 大文字小文字を区別しない）の planned 行が既にあれば、新規作成せず desired_units を
 * インクリメントして統合する (#522, #447)。見つからなければ null。
 *
 * #952: `desired_units` の加算は「直前に読んだ値」を前提にした絶対値の書き込みの
 * ため、`.eq("desired_units", <直前に読んだ値>)` を条件に付けた楽観的排他制御を行う。
 * 2つの並行マージ（例: bulkConsumeItems が複数アイテムに対して並列発火する
 * maybeAutoReorder）が同じ行を同時に読むと、条件に一致する行が0件になり
 * ロストアップデートを防げる。0件だった場合は最新の行を再取得し、その値を基準に
 * 増分を計算し直してリトライする（23505 競合時のリトライパターンと同様）。
 */
const mergeIntoDuplicatePlannedItem = async (
  input: UpsertShoppingItemInput,
): Promise<ShoppingItem | null> => {
  const plannedRows = await fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("shopping_list_items")
      .select("*")
      .eq("status", "planned")
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw new Error(error.message);
    return (data ?? []) as ShoppingItem[];
  });

  let duplicate = findDuplicatePlannedItem(plannedRows, input);
  if (!duplicate) return null;

  for (let attempt = 0; attempt < MAX_MERGE_ATTEMPTS; attempt++) {
    const { data, error } = await supabase
      .from("shopping_list_items")
      .update({
        desired_units: duplicate.desired_units + (input.desired_units ?? 1),
        note: input.note ?? duplicate.note,
        linked_item_id: duplicate.linked_item_id ?? input.linked_item_id ?? null,
      })
      .eq("id", duplicate.id)
      .eq("desired_units", duplicate.desired_units)
      .select()
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return data as ShoppingItem;

    // desired_units が読み取り時から変わっていた(並行マージがあった)ため、
    // 最新の行を再取得して増分を計算し直す。status="planned"も再度絞り込み、
    // 再取得までの間に行が購入済み等へ遷移していた場合は統合対象から除外する
    // （そうしないと在庫に紐づかない別ステータスの行へ誤って統合してしまう）。
    const { data: refreshed, error: refreshError } = await supabase
      .from("shopping_list_items")
      .select("*")
      .eq("id", duplicate.id)
      .eq("status", "planned")
      .maybeSingle();
    if (refreshError) throw new Error(refreshError.message);
    // 再取得中に行自体が削除された、またはplannedでなくなった(購入/削除された)
    // 場合は統合対象が消えたとみなし、呼び出し元の通常の新規作成/挿入パスに委ねる。
    if (!refreshed) return null;
    duplicate = refreshed as ShoppingItem;
  }

  throw new ConcurrentUpdateError();
};

/** 品名の変更先が、すでにリストにある（#1547）。 */
class DuplicateShoppingNameError extends Error {
  constructor() {
    super("Another planned shopping item has the same name");
    this.name = "DuplicateShoppingNameError";
  }
}

/** `useUpsertShoppingItem` の実処理。単体テストのため素の関数として切り出している。 */
export const upsertShoppingItem = async (input: UpsertShoppingItemInput) => {
  requireOnline();
  const user = await requireAuthenticatedUser();

  if (!input.id) {
    const merged = await mergeIntoDuplicatePlannedItem(input);
    if (merged) return merged;
  }

  // 既存行の編集時、呼び出し元が linked_item_id を渡さない（undefined）ケースが
  // 大半のため、その場合は既存値を保持する。明示的に null/値が渡された場合のみ
  // 上書きする (#619: インライン編集で linked_item_id が失われる問題の修正)。
  let linkedItemId = input.linked_item_id;
  if (input.id && linkedItemId === undefined) {
    const { data: existing, error: existingError } = await supabase
      .from("shopping_list_items")
      .select("linked_item_id")
      .eq("id", input.id)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    linkedItemId = existing?.linked_item_id ?? null;
  }

  const fields = {
    name: input.name,
    desired_units: input.desired_units ?? 1,
    note: input.note ?? null,
    linked_item_id: linkedItemId ?? null,
  };
  // #1177: 既存行の編集では user_id（作成者）を送らない。世帯メンバーが作成した行を
  // upsert すると ON CONFLICT DO UPDATE の SET に user_id が含まれ、作成者変更を禁止する
  // トリガー (42501) に弾かれるため、編集は素の UPDATE にする。
  const { data, error } = input.id
    ? await supabase.from("shopping_list_items").update(fields).eq("id", input.id).select().single()
    : await supabase
        .from("shopping_list_items")
        .insert({ user_id: user.id, ...fields })
        .select()
        .single();
  if (error) {
    // #766: a concurrent request may have inserted/matched a same-name (or
    // same linked_item_id) planned row between our client-side check above
    // and this insert, tripping the DB-level unique constraint
    // (shopping_planned_name_unique / shopping_planned_linked_item_unique).
    // Retry the merge now that the conflicting row actually exists, instead
    // of surfacing a raw constraint-violation error to the user.
    if (!input.id && error.code === "23505") {
      const merged = await mergeIntoDuplicatePlannedItem(input);
      if (merged) return merged;
    }
    if (error.code === "23505") throw new DuplicateShoppingNameError();
    throw new Error(error.message);
  }
  return data;
};

/**
 * 在庫アラートからの追加。同じ在庫に紐づく予定の行がすでにあれば何もしない。
 * 応答だけが失われてキューから再送されたとき、希望数を二重に足さないため。
 */
export const addAlertToShoppingList = async (input: UpsertShoppingItemInput) => {
  if (input.linked_item_id) {
    requireOnline();
    const { data, error } = await supabase
      .from("shopping_list_items")
      .select("*")
      .eq("status", "planned")
      .eq("linked_item_id", input.linked_item_id)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return data;
  }
  return upsertShoppingItem(input);
};

export interface ShoppingMutationOptions {
  /**
   * #1402: オフラインキュー（`useOfflineActionQueue`）経由で呼ぶ mutation 用。
   * 通信できなかったエラー（`OfflineError` / `isNetworkFetchError`）はキューに積まれ
   * あとで再送されるため、エラートーストを出さない（呼び出し元が「キューに積んだ」
   * ことを伝える）。それ以外のエラーは従来どおりトーストする。
   */
  suppressQueueableErrorToast?: boolean;
}

/** #1402: オフラインキューに積まれる（あとで再送される）エラーか。 */
export const isQueueableShoppingError = (error: unknown): boolean =>
  error instanceof OfflineError || isNetworkFetchError(error);

export const useUpsertShoppingItem = ({
  suppressQueueableErrorToast = false,
  fromAlert = false,
}: ShoppingMutationOptions & {
  /** 在庫アラートからの追加（{@link addAlertToShoppingList}）。 */
  fromAlert?: boolean;
} = {}) => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: fromAlert ? addAlertToShoppingList : upsertShoppingItem,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [QUERY_KEY] });
    },
    onError: (error) => {
      if (suppressQueueableErrorToast && isQueueableShoppingError(error)) return;
      if (error instanceof OfflineError) {
        toast(t("offlineError"), "error");
      } else if (error instanceof ConcurrentUpdateError) {
        toast(t("lotConflictError"), "error");
      } else if (error instanceof DuplicateShoppingNameError) {
        toast(t("duplicateShoppingNameError"), "error");
      } else {
        toast(t("unknownError"), "error");
      }
    },
  });
};

export const useDeleteShoppingItem = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: async (id: string) => {
      requireOnline();
      const { error } = await supabase.from("shopping_list_items").delete().eq("id", id);
      if (error) throw new Error(error.message);
    },
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: [QUERY_KEY] });
      const snapshot = qc.getQueriesData<ShoppingItem[]>({ queryKey: [QUERY_KEY] });
      qc.setQueriesData<ShoppingItem[]>({ queryKey: [QUERY_KEY] }, (old) =>
        Array.isArray(old) ? old.filter((item) => item.id !== id) : old,
      );
      return { snapshot };
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: [QUERY_KEY] });
    },
    onError: (error, _id, context) => {
      for (const [key, data] of context?.snapshot ?? []) {
        qc.setQueryData(key, data);
      }
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

/** Restore the server-captured row; client snapshots cannot supply creator metadata. */
export const restoreShoppingItem = async (item: ShoppingItem): Promise<void> => {
  requireOnline();
  const { error } = await supabase.rpc("restore_shopping_item", { p_id: item.id });
  if (error) throw new Error(error.message);
};

const markShoppingItemPurchased = async (shoppingItemId: string, itemId: string) => {
  const { error } = await supabase
    .from("shopping_list_items")
    .update({
      status: "purchased",
      purchased_at: new Date().toISOString(),
      created_item_id: itemId,
    })
    .eq("id", shoppingItemId);
  if (error) throw new Error(error.message);
};

/**
 * 既存アイテムへ統合する購入パス（linked_item_id一致 / バーコード一致）で、
 * フォーム入力を items テーブルへ反映するためのフィールド抽出 (#830)。
 *
 * `item_type`（種別）は含める。購入店（`store_name`）は `item_lots` の列で
 * `lotValuesFromForm` が保存し、タグは items_to_tags なので呼び出し側（購入画面）が別途保存する。
 *
 * `barcode` は入力があるときだけ含める（空欄で登録済みの値を消さない、#1545）。
 * `units`/`content_amount`/`content_unit` 等は含めない —
 * これらはロット（`lotValuesFromForm`）または `syncItemAggregate` が
 * 別途扱う値であり、購入フォームの `units`（今回購入した数量）を
 * そのまま item 側の `units` に書くと在庫数が壊れるため。
 * `normalizeUpdateValues` を使うことで null 正規化のルールを
 * `useItems.ts`（通常の編集パス）と揃える。
 */
const mergeableItemFieldsFromForm = (itemValues: ItemFormValues) =>
  normalizeUpdateValues({
    ...(itemValues.barcode ? { barcode: itemValues.barcode } : {}),
    category_id: itemValues.category_id,
    storage_location_id: itemValues.storage_location_id,
    notes: itemValues.notes,
    minimum_stock: itemValues.minimum_stock,
    auto_reorder: itemValues.auto_reorder,
    reorder_threshold: itemValues.reorder_threshold,
    reorder_lead_days: itemValues.reorder_lead_days,
    days_use_after_opening: itemValues.days_use_after_opening,
    warranty_until: itemValues.warranty_until,
    expiry_type: itemValues.expiry_type,
    item_type: itemValues.item_type,
    image_path: itemValues.image_path,
    // 保管場所とそろえて保存する。片方だけだと前の場所のピンが残る（#1523）。
    // 項目がない古いオフラインキューの入力では、今のピンを変えない。
    ...(itemValues.pin_x !== undefined && itemValues.pin_y !== undefined
      ? { pin_x: itemValues.pin_x, pin_y: itemValues.pin_y }
      : {}),
  });

export const lotValuesFromForm = (itemValues: ItemFormValues) => ({
  units: itemValues.units ?? 1,
  opened_remaining: itemValues.opened_remaining ?? null,
  unit_price: itemValues.unit_price ?? null,
  purchase_date: itemValues.purchase_date || null,
  expiry_date: itemValues.expiry_date || null,
  store_name: itemValues.store_name ?? null,
});

/** Atomically move every purchased row into immutable purchase history. */
export const archivePurchasedItems = async (): Promise<void> => {
  requireOnline();
  const { error } = await supabase.rpc("archive_purchased_shopping_items");
  if (error) throw new Error(error.message);
};

export const useDeleteAllPurchasedItems = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: archivePurchasedItems,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: [QUERY_KEY] }),
        qc.invalidateQueries({ queryKey: PURCHASE_HISTORY_KEY }),
      ]);
    },
    onError: (error) => {
      if (error instanceof OfflineError) {
        toast(t("offlineError"), "error");
      } else {
        toast(t("unknownError"), "error");
      }
    },
  });
};

/**
 * `purchaseShoppingItem` の既存アイテム統合4パス（linked_item_id一致/バーコード一致 ×
 * アクティブ/削除済み復活）共通の冪等化ガード（#912）。
 *
 * ロットは買い物行と対象アイテムから決まる ID で作るため（#1404）、`syncItemAggregate` や
 * `markShoppingItemPurchased` の失敗後に同じ購入をやり直しても二重にならない。予約済みでも
 * 毎回 `createLot` を呼び、やり直しの前に直した個数や期限を反映する（#1595）。
 * `created_item_id` の予約は、ロットを作った後に 1 回だけ行う。
 */
const reserveAndCreateLot = async (
  shoppingItemId: string,
  userId: string,
  targetItemId: string,
  alreadyReservedItemId: string | null,
  lot: ReturnType<typeof lotValuesFromForm>,
): Promise<void> => {
  await createLot(userId, targetItemId, lot, await purchaseLotIdFor(shoppingItemId, targetItemId));
  if (alreadyReservedItemId === targetItemId) return;
  const { error: reserveError } = await supabase
    .from("shopping_list_items")
    .update({ created_item_id: targetItemId })
    .eq("id", shoppingItemId);
  if (reserveError) throw reserveError;
};

/**
 * 購入確定で使う在庫アイテム行を書き込む。
 *
 * #1397: 以前は `upsert({ ..., user_id })` だったが、ON CONFLICT DO UPDATE は UPDATE として
 * 扱われ、作成者（user_id）の変更を禁止するトリガー（42501）に弾かれる。前回の試行を
 * 別の世帯メンバーが再開すると毎回失敗していたため、行が既にあるときは user_id を
 * 送らない素の UPDATE にし、無いときだけ user_id 付きで INSERT する。
 *
 * @param mayExist 前回の試行で行が作られている可能性があるとき true（UPDATE を先に試す）。
 */
const writePurchaseItem = async (
  itemId: string,
  userId: string,
  itemValues: ItemFormValues,
  mayExist: boolean,
): Promise<Item> => {
  const fields = normalizeCreateValues(itemValues);
  if (mayExist) {
    const { data: updated, error: updateError } = await supabase
      .from("items")
      .update(fields)
      .eq("id", itemId)
      .select()
      .maybeSingle();
    // PostgrestError のまま投げ、code（RLS 拒否・制約違反など）を onError の分類に残す。
    if (updateError) throw updateError;
    if (updated) return updated as Item;
    // 予約済みでも行が無い（作成前に失敗していた等）ときは新規作成する。
  }
  const { data: inserted, error: insertError } = await supabase
    .from("items")
    .insert({ ...fields, id: itemId, user_id: userId })
    .select()
    .single();
  if (insertError) {
    // 同じ購入を別の端末・メンバーが同時に確定し、先に行ができた場合は UPDATE に切り替える。
    if (!mayExist && insertError.code === "23505") {
      return writePurchaseItem(itemId, userId, itemValues, true);
    }
    throw insertError;
  }
  return inserted as Item;
};

/**
 * 購入確定の新規作成パス（バーコードなし or 既存アイテムなし）。
 * `derivedItemId` は買い物行 ID から決まる ID（{@link purchaseItemIdFor}）。
 */
const createItemForPurchase = async (
  shoppingItemId: string,
  userId: string,
  itemValues: ItemFormValues,
  reservedItemId: string | null,
  derivedItemId: string,
  resuming = false,
): Promise<Item> => {
  // バーコードなし or 既存アイテムなし → 新規作成（冪等化）
  // created_item_id が既に設定されている場合はリトライ: 同じIDの既存行を update（無ければ insert）
  // （reservedItemId は冒頭の shoppingRowForLink 取得で既に読み込み済み）。
  // 未予約なら買い物行 ID から決定的に導いた ID を使う。下の予約がアイテム作成後に
  // しか書けないため、作成後・予約前に失敗しても次の試行が同じ ID の行を書き直し、
  // 在庫アイテムが二重に作られない。
  const newItemId = reservedItemId ?? derivedItemId;

  // #732: reuse the same field list as the normal creation path
  // (useItems.ts's createItem) so expiry_type / minimum_stock / auto_reorder /
  // reorder_threshold / pin position etc. aren't silently dropped just
  // because the item happened to be created via the shopping list purchase
  // flow instead of NewItemPage.
  // 予約済み（reservedItemId あり）または再開（resuming）のときは、前回の試行で行が
  // 作られている。作成者が別の世帯メンバーでも続きを実行できるよう user_id を送らない（#1397）。
  const newItem = await writePurchaseItem(
    newItemId,
    userId,
    itemValues,
    resuming || reservedItemId !== null,
  );

  // created_item_id はアイテム作成「後」に予約する。shopping_list_items の RLS は
  // 「created_item_id が同じ世帯の items に存在すること」を要求するため、作成前に
  // 予約すると必ず `new row violates row-level security policy` で失敗し、既存
  // アイテムと紐付かない商品が在庫に追加できなかった（世帯共有 RLS 導入後の回帰）。
  // 予約に失敗しても、ID は買い物行から決まるのでリトライで重複作成はされない。
  if (!reservedItemId) {
    const { error: reserveError } = await supabase
      .from("shopping_list_items")
      .update({ created_item_id: newItemId })
      .eq("id", shoppingItemId);
    if (reserveError) throw reserveError;
  }

  // Fix #211: ロットが未作成の場合のみ追加（リトライ時の重複を防ぐ）。この購入で作った
  // ロットだけがあるときは、createLot が最後の入力に揃える（#1595）。
  const lotId = await purchaseLotIdFor(shoppingItemId, newItem.id);
  const { data: existingLots, error: existingLotsError } = await supabase
    .from("item_lots")
    .select("id")
    .eq("item_id", newItemId);
  if (existingLotsError) throw existingLotsError;
  if (!existingLots || existingLots.every((lot) => lot.id === lotId)) {
    await createLot(userId, newItem.id, lotValuesFromForm(itemValues), lotId);
  }

  await syncItemAggregate(newItem.id);
  await markShoppingItemPurchased(shoppingItemId, newItem.id);

  return newItem as Item;
};

/** 購入の結果。`_` で始まる項目は呼び出し側の後処理用で、DB の列ではない。 */
export type PurchasedItem = Item & {
  _stacked?: boolean;
  _revived?: boolean;
  /** 今の値をダイアログに表示していたアイテムへ加算したとき true。 */
  _prefilled?: boolean;
  /** ほかの端末やメンバーが先に購入済みにしていたため、何も書き込まなかったとき true（#1596）。 */
  _alreadyPurchased?: boolean;
  /** 加算する前の画像。差し替えたときに古いファイルを消すために使う。 */
  _previousImagePath?: string | null;
};

/**
 * ショッピングリストのアイテムを「購入済み」にし、対応する在庫アイテムを
 * 作成/スタック/復活させる。各クエリの `error` を必ず検査し、失敗時は
 * throw して mutation を失敗させることで、重複アイテム作成を防ぐ（#440）。
 */
export const purchaseShoppingItem = async ({
  shoppingItemId,
  itemValues,
  applyMergeFields = false,
  linkedItemId: confirmedLinkedItemId = null,
}: PurchaseInput): Promise<PurchasedItem> => {
  requireOnline();
  const user = await requireAuthenticatedUser();

  // Fix #447: linked_item_id（「補充」等で元アイテムに紐付けられた行）があれば、
  // バーコード一致より優先して元アイテムへ統合する。バーコード未登録のアイテムでも
  // 別行に分裂せず、正しく元アイテムに戻せるようにする。
  // created_item_id も併せて取得し、新規作成パス（Fix #211）と既存アイテム統合
  // パス（#912）の両方でリトライ時の冪等化予約チェックに使う。
  const { data: shoppingRowForLink, error: shoppingRowForLinkError } = await supabase
    .from("shopping_list_items")
    .select("linked_item_id, created_item_id, status")
    .eq("id", shoppingItemId)
    .maybeSingle();
  if (shoppingRowForLinkError) throw shoppingRowForLinkError;
  const linkedItemId = shoppingRowForLink
    ? shoppingRowForLink.linked_item_id
    : confirmedLinkedItemId;
  const reservedItemId = shoppingRowForLink?.created_item_id ?? null;

  // 前回の試行が新規作成パスでアイテムを作った後、created_item_id の予約前に
  // 失敗していた場合は、その続きから再開する。でないとバーコード一致経路が
  // 作成済みのアイテムを「既存アイテム」として拾い、スタック扱い（画像を
  // アップロードしない）になったり、ロットを二重に作ったりする。
  const derivedItemId = await purchaseItemIdFor(shoppingItemId);

  // #1596: 先に購入済みになった行は、購入後に編集されていることがある。古い入力で上書きしない。
  if (shoppingRowForLink?.status === "purchased" && reservedItemId) {
    const { data: purchasedItem, error: purchasedItemError } = await supabase
      .from("items")
      .select("*")
      .eq("id", reservedItemId)
      .maybeSingle();
    if (purchasedItemError) throw purchasedItemError;
    if (purchasedItem) {
      const item = purchasedItem as Item;
      return {
        ...item,
        _alreadyPurchased: true,
        // この購入で作ったアイテムに写真がなければ、選んだ写真を付けてよい（応答だけ失われた場合）。
        _stacked: item.id !== derivedItemId || !!item.image_path,
      };
    }
  }

  if (!reservedItemId) {
    const { data: resumableItem, error: resumableItemError } = await supabase
      .from("items")
      .select("id")
      .eq("id", derivedItemId)
      .maybeSingle();
    if (resumableItemError) throw resumableItemError;
    if (resumableItem) {
      return createItemForPurchase(shoppingItemId, user.id, itemValues, null, derivedItemId, true);
    }
  } else if (reservedItemId === derivedItemId) {
    // 新規作成パスはロットを作る「前」に予約するため、予約済みでもロットは無いことがある。
    // バーコード一致経路に進むと「予約済み = ロット作成済み」とみなされ、在庫 0 のまま
    // 購入済みになる。必ず新規作成の続きから再開する。
    return createItemForPurchase(
      shoppingItemId,
      user.id,
      itemValues,
      reservedItemId,
      derivedItemId,
      true,
    );
  }

  if (linkedItemId) {
    const { data: linkedActiveItem, error: linkedActiveItemError } = await supabase
      .from("items")
      .select("*")
      .eq("id", linkedItemId)
      .is("deleted_at", null)
      .maybeSingle();
    if (linkedActiveItemError) throw linkedActiveItemError;

    if (linkedActiveItem) {
      // #830: フォームで入力されたカテゴリ/保管場所/メモ等を、ロット追加だけでなく
      // 統合先の items 行にも反映する。ただし、フォームが実際にこのアイテムの
      // 既存値でプリフィルされていた場合（`applyMergeFields`）に限る — でなければ
      // 空欄の入力項目をそのまま書き込み、ユーザーに見せていない既存の
      // カテゴリ/保管場所/メモ等を消してしまう（#879セルフレビュー）。
      const updatedLinkedItem = applyMergeFields
        ? await (async () => {
            const { data, error } = await supabase
              .from("items")
              .update({
                ...mergeableItemFieldsFromForm(itemValues),
                updated_at: new Date().toISOString(),
              })
              .eq("id", linkedActiveItem.id)
              .select()
              .single();
            if (error) throw error;
            return data as Item;
          })()
        : linkedActiveItem;
      await reserveAndCreateLot(
        shoppingItemId,
        user.id,
        linkedActiveItem.id,
        reservedItemId,
        lotValuesFromForm(itemValues),
      );
      if (!applyMergeFields) await saveEnteredWarranty(linkedActiveItem.id, itemValues);
      await syncItemAggregate(linkedActiveItem.id);
      await markShoppingItemPurchased(shoppingItemId, linkedActiveItem.id);
      // 既存アイテムへのスタック。呼び出し側が画像アップロードで既存画像を
      // 上書きしないよう _stacked を立てる（バーコード一致経路と同じ規約、#894）。
      return {
        ...(updatedLinkedItem as Item),
        _stacked: true,
        _prefilled: applyMergeFields,
        _previousImagePath: linkedActiveItem.image_path,
      };
    }

    const { data: linkedDeletedItem, error: linkedDeletedItemError } = await supabase
      .from("items")
      .select("*")
      .eq("id", linkedItemId)
      .not("deleted_at", "is", null)
      .maybeSingle();
    if (linkedDeletedItemError) throw linkedDeletedItemError;

    if (linkedDeletedItem && linkedDeletedItem.deletion_reason !== "expired_waste") {
      // このパスはフォームがプリフィルされない（#879セルフレビュー、
      // PurchaseInput.applyMergeFields のコメント参照）ため、items 側の
      // フィールドは復活(deleted_at解除)のみで、フォーム入力は反映しない
      // （入力された保証期限だけは保存する。バーコード一致の経路も同じ、#1502）。
      const revivedLinked = await reviveSoftDeletedItem(linkedDeletedItem.id);
      await reserveAndCreateLot(
        shoppingItemId,
        user.id,
        linkedDeletedItem.id,
        reservedItemId,
        lotValuesFromForm(itemValues),
      );
      await saveEnteredWarranty(linkedDeletedItem.id, itemValues);
      await syncItemAggregate(linkedDeletedItem.id);
      await markShoppingItemPurchased(shoppingItemId, revivedLinked.id);
      // 既存アイテムの復活。呼び出し側が画像アップロードで既存画像を
      // 上書きしないよう _revived を立てる（バーコード一致経路と同じ規約、#894）。
      return { ...(revivedLinked as Item), _revived: true };
    }
    // 元アイテムが見つからない（削除済みでも復元できない等）場合はバーコード/新規作成に fallback
  }

  // Fix #212: バーコードが一致するアクティブなアイテムにスタック
  if (itemValues.barcode) {
    const { data: activeItem, error: activeItemError } = await supabase
      .from("items")
      .select("*")
      .in("barcode", barcodeVariants(itemValues.barcode))
      .is("deleted_at", null)
      // 表記違いで重複登録済みの場合も、フォームへ自動入力した商品（useBarcodeLookup）に積み増す
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (activeItemError) throw activeItemError;

    if (activeItem) {
      // バーコード一致は購入完了時にしか対象アイテムが判明せず、フォームは
      // プリフィルされない（#879セルフレビュー）ため、items 側のフィールド
      // は反映しない。ロット追加・集計のみ行う。
      await reserveAndCreateLot(
        shoppingItemId,
        user.id,
        activeItem.id,
        reservedItemId,
        lotValuesFromForm(itemValues),
      );
      await saveEnteredWarranty(activeItem.id, itemValues);
      await syncItemAggregate(activeItem.id);
      await markShoppingItemPurchased(shoppingItemId, activeItem.id);
      // 既存アイテムへのスタック。呼び出し側が画像アップロードで既存画像を
      // 上書きしないよう _stacked を立てる（NewItemPage と同じ規約）。
      return { ...(activeItem as Item), _stacked: true };
    }

    // Fix #212: ソフトデリート済みアイテムを復活
    const { data: deletedItem, error: deletedItemError } = await supabase
      .from("items")
      .select("*")
      .in("barcode", barcodeVariants(itemValues.barcode))
      .not("deleted_at", "is", null)
      .or("deletion_reason.is.null,deletion_reason.neq.expired_waste")
      // 新規登録（findRevivableItemByBarcode）と同じアイテムを選ぶ
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (deletedItemError) throw deletedItemError;

    if (deletedItem) {
      // バーコード一致による復活も購入完了時にしか対象が判明せずプリフィル
      // されない（#879セルフレビュー）ため、items 側は復活のみでフォーム
      // 入力は反映しない。
      const revived = await reviveSoftDeletedItem(deletedItem.id);
      await reserveAndCreateLot(
        shoppingItemId,
        user.id,
        deletedItem.id,
        reservedItemId,
        lotValuesFromForm(itemValues),
      );
      await saveEnteredWarranty(deletedItem.id, itemValues);
      await syncItemAggregate(deletedItem.id);
      await markShoppingItemPurchased(shoppingItemId, revived.id);
      return { ...(revived as Item), _revived: true };
    }
  }

  return createItemForPurchase(shoppingItemId, user.id, itemValues, reservedItemId, derivedItemId);
};

/**
 * 購入確定（在庫に追加）失敗時のトーストメッセージ。CLAUDE.md「i18n キーの動的参照ルール」に
 * 従い Key Map 経由で参照する（静的抽出で未検出のキーは locales 側で手動管理）。
 */
const SAVE_ERROR_MESSAGE_KEY = {
  network: "networkError",
  auth: "sessionExpiredError",
  schemaMismatch: "schemaMismatchError",
  permission: "permissionError",
  invalidInput: "invalidInputError",
  duplicate: "duplicateError",
  unknown: "unknownError",
} as const satisfies Record<SaveErrorKind, string>;

export const usePurchaseShoppingItem = ({
  suppressQueueableErrorToast = false,
}: ShoppingMutationOptions = {}) => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: purchaseShoppingItem,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: [QUERY_KEY] }),
        qc.invalidateQueries({ queryKey: ["items"] }),
        qc.invalidateQueries({ queryKey: LOTS_KEY }),
      ]);
    },
    onError: (error) => {
      if (suppressQueueableErrorToast && isQueueableShoppingError(error)) return;
      if (error instanceof OfflineError) {
        toast(t("offlineError"), "error");
        return;
      }
      // 「エラーが発生しました」だけでは原因も次の行動も分からないため、原因別の
      // メッセージに DB が返した詳細を添え、長めに表示する。調査用に元のエラーも残す。
      // oxlint-disable-next-line no-console
      console.error("Failed to purchase shopping item:", error);
      const message = t(SAVE_ERROR_MESSAGE_KEY[classifySaveError(error)]);
      const detail = getErrorDetail(error);
      toast(detail ? t("errorWithDetail", { message, detail }) : message, "error", {
        durationMs: 10000,
      });
    },
  });
};
