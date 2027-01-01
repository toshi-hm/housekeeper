import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { removeItemImageFile } from "@/hooks/useItemImage";
import { createLot, LOTS_KEY, reviveSoftDeletedItem, syncItemAggregate } from "@/hooks/useItemLots";
import { maybeAutoReorder } from "@/lib/autoReorder";
import { barcodeVariants } from "@/lib/barcode";
import { purchaseLotIdFor } from "@/lib/deterministicId";
import { upsertItemInListCache } from "@/lib/itemCache";
import { matchesItemSearch } from "@/lib/itemSearch";
import { OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { isSchemaMismatchError } from "@/lib/supabaseErrors";
import { chunkArray, fetchAllPages } from "@/lib/supabasePagination";
import { useToast } from "@/lib/toast-context";
import {
  type Item,
  type ItemDeletionReason,
  type ItemFilters,
  type ItemFormValues,
  type ItemSortKey,
} from "@/types/item";

export type { ItemFilters, ItemSortKey };

/** サーバーへ送る絞り込み。検索語は `useItems` が手元で適用する。 */
type ItemQueryFilters = Omit<ItemFilters, "search">;

const ITEMS_KEY = ["items"] as const;

type MutationErrorKind = "offline" | "schemaMismatch" | "unknown";

/**
 * ミューテーション失敗時のトーストメッセージ。CLAUDE.md「i18n キーの動的参照ルール」に
 * 従い、テンプレートリテラル連結ではなく Key Map 経由で参照する（静的抽出で解決できないキーも
 * あり得るため、locales 側を確認する）。
 */
const MUTATION_ERROR_MESSAGE_KEY = {
  offline: "common:offlineError",
  schemaMismatch: "common:schemaMismatchError",
  unknown: "common:unknownError",
} as const satisfies Record<MutationErrorKind, string>;

/**
 * 失敗理由を分類する。`schemaMismatch` は本番DBにマイグレーションが適用されて
 * いない（アプリが送った列/RPCがDB側に無い）ケースで、リトライしても回復しない。
 * この区別が無いと保存失敗が一律「エラーが発生しました」になり、原因が
 * 画面からもコンソールからも分からなくなる。
 */
const classifyMutationError = (error: unknown): MutationErrorKind => {
  if (error instanceof OfflineError) return "offline";
  if (isSchemaMismatchError(error)) {
    // 一律トーストだけだと調査の手掛かりが残らないため、元のエラーは必ず出す。
    // oxlint-disable-next-line no-console
    console.error(
      "Supabase schema mismatch: DBがアプリの期待するスキーマを持っていません。" +
        "supabase/migrations の適用漏れの可能性があります (supabase db push)。",
      error,
    );
    return "schemaMismatch";
  }
  return "unknown";
};

const matchesItemFilters = (item: Item, filters: ItemQueryFilters): boolean => {
  if (item.deleted_at) return false;
  if (filters.categoryId && item.category_id !== filters.categoryId) return false;
  if (filters.storageLocationId && item.storage_location_id !== filters.storageLocationId)
    return false;
  return true;
};

/**
 * PostgREST の `.or()` フィルタ構文で予約されている文字（`,` `(` `)`）を含む検索語でも
 * 安全に渡せるよう、値をダブルクォートで囲みエスケープする。
 * （`\` と `"` はダブルクォート内で意味を持つためエスケープが必要）
 */
export const escapeOrFilterValue = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

/**
 * ILIKE パターン言語のワイルドカード（`%` `_`）と、そのエスケープ文字自身（`\`）を
 * リテラル文字として扱えるようにエスケープする。ワイルドカードで囲まない
 * 完全一致（大文字小文字無視）用途向け。`escapeOrFilterValue` と組み合わせて使う
 * （先にこちらを適用してから `escapeOrFilterValue` で `.or()` フィルタ値としてエスケープする）。
 */
export const escapeIlikeWildcards = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");

export const fetchItems = async (
  filters: ItemQueryFilters = {},
  sort: ItemSortKey = "created_at",
): Promise<Item[]> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  const buildQuery = () => {
    let query = supabase.from("items").select("*").is("deleted_at", null);

    if (filters.categoryId) {
      query = query.eq("category_id", filters.categoryId);
    }
    if (filters.storageLocationId) {
      query = query.eq("storage_location_id", filters.storageLocationId);
    }

    if (sort === "expiry_date") {
      query = query.order("expiry_date", { ascending: true, nullsFirst: false });
    } else {
      // #1038: purchase_date / created_at の降順ソートでは、PostgREST のデフォルト
      // （降順時 NULLS FIRST）だとクライアント側の再ソート（compareNullableDatesDesc、
      // null を末尾固定）と食い違うため、明示的に null を末尾へ揃える。
      query = query.order(sort, { ascending: false, nullsFirst: false });
    }
    // #622: tiebreaker so pagination (.range()) is deterministic even when
    // many rows share the same sort value.
    return query.order("id", { ascending: true });
  };

  // #622: a single unbounded select silently truncates once a user's items
  // exceed PostgREST's row cap (default 1000). Page through instead.
  return fetchAllPages(async (from, to) => {
    const { data, error } = await buildQuery().range(from, to);
    if (error) throw error;
    return (data ?? []) as Item[];
  });
};

export const fetchItem = async (id: string): Promise<Item> => {
  const { data, error } = await supabase
    .from("items")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .single();
  if (error) throw error;
  return data as Item;
};

export const normalizeCreateValues = (values: ItemFormValues) => ({
  name: values.name,
  barcode: values.barcode || null,
  category_id: values.category_id || null,
  item_type: values.item_type ?? null,
  storage_location_id: values.storage_location_id || null,
  units: values.units ?? 1,
  content_amount: values.content_amount ?? 1,
  content_unit: values.content_unit ?? "個",
  opened_remaining:
    values.opened_remaining !== undefined && values.opened_remaining !== null
      ? values.opened_remaining
      : null,
  purchase_date: values.purchase_date || null,
  expiry_date: values.expiry_date || null,
  expiry_type: values.expiry_type ?? null,
  warranty_until: values.warranty_until || null,
  notes: values.notes || null,
  image_path: values.image_path || null,
  minimum_stock:
    values.minimum_stock !== undefined && values.minimum_stock !== null
      ? values.minimum_stock
      : null,
  days_use_after_opening:
    values.days_use_after_opening !== undefined && values.days_use_after_opening !== null
      ? values.days_use_after_opening
      : null,
  auto_reorder: values.auto_reorder ?? false,
  reorder_threshold:
    values.reorder_threshold !== undefined && values.reorder_threshold !== null
      ? values.reorder_threshold
      : null,
  reorder_lead_days:
    values.reorder_lead_days !== undefined && values.reorder_lead_days !== null
      ? values.reorder_lead_days
      : null,
  pin_x: values.pin_x !== undefined && values.pin_x !== null ? values.pin_x : null,
  pin_y: values.pin_y !== undefined && values.pin_y !== null ? values.pin_y : null,
});

const hasOwn = <K extends PropertyKey>(obj: object, key: K): obj is Record<K, unknown> =>
  Object.prototype.hasOwnProperty.call(obj, key);

export const normalizeUpdateValues = (values: Partial<ItemFormValues>) => {
  const normalized: Record<string, unknown> = {};

  if (hasOwn(values, "name") && values.name !== undefined) normalized.name = values.name;

  if (hasOwn(values, "barcode")) normalized.barcode = values.barcode || null;
  if (hasOwn(values, "category_id")) normalized.category_id = values.category_id || null;
  if (hasOwn(values, "item_type")) normalized.item_type = values.item_type ?? null;
  if (hasOwn(values, "storage_location_id")) {
    normalized.storage_location_id = values.storage_location_id || null;
  }

  if (hasOwn(values, "units") && values.units !== undefined) normalized.units = values.units;
  if (hasOwn(values, "content_amount") && values.content_amount !== undefined) {
    normalized.content_amount = values.content_amount;
  }
  if (hasOwn(values, "content_unit") && values.content_unit !== undefined) {
    normalized.content_unit = values.content_unit;
  }
  if (hasOwn(values, "opened_remaining") && values.opened_remaining !== undefined) {
    normalized.opened_remaining = values.opened_remaining;
  }

  if (hasOwn(values, "purchase_date")) normalized.purchase_date = values.purchase_date || null;
  if (hasOwn(values, "expiry_date")) normalized.expiry_date = values.expiry_date || null;
  if (hasOwn(values, "warranty_until")) normalized.warranty_until = values.warranty_until || null;
  if (hasOwn(values, "expiry_type")) {
    normalized.expiry_type = values.expiry_type ?? null;
  }
  if (hasOwn(values, "notes")) normalized.notes = values.notes || null;
  if (hasOwn(values, "image_path")) normalized.image_path = values.image_path || null;
  if (hasOwn(values, "minimum_stock")) {
    normalized.minimum_stock =
      values.minimum_stock !== undefined && values.minimum_stock !== null
        ? values.minimum_stock
        : null;
  }
  if (hasOwn(values, "days_use_after_opening")) {
    normalized.days_use_after_opening =
      values.days_use_after_opening !== undefined && values.days_use_after_opening !== null
        ? values.days_use_after_opening
        : null;
  }
  if (hasOwn(values, "auto_reorder") && values.auto_reorder !== undefined) {
    normalized.auto_reorder = values.auto_reorder;
  }
  if (hasOwn(values, "reorder_threshold")) {
    normalized.reorder_threshold =
      values.reorder_threshold !== undefined && values.reorder_threshold !== null
        ? values.reorder_threshold
        : null;
  }
  if (hasOwn(values, "reorder_lead_days")) {
    normalized.reorder_lead_days =
      values.reorder_lead_days !== undefined && values.reorder_lead_days !== null
        ? values.reorder_lead_days
        : null;
  }
  if (hasOwn(values, "pin_x")) {
    normalized.pin_x = values.pin_x !== undefined && values.pin_x !== null ? values.pin_x : null;
  }
  if (hasOwn(values, "pin_y")) {
    normalized.pin_y = values.pin_y !== undefined && values.pin_y !== null ? values.pin_y : null;
  }

  return normalized;
};

/**
 * 既存アイテムへロットだけを追加する経路でも、入力された保証期限は保存する (#1465)。
 * 未入力なら既存の値を残す。
 */
export const saveEnteredWarranty = async (
  itemId: string,
  values: ItemFormValues,
): Promise<void> => {
  if (!values.warranty_until) return;
  const { error } = await supabase
    .from("items")
    .update({ warranty_until: values.warranty_until })
    .eq("id", itemId);
  if (error) throw error;
};

/**
 * バーコードが一致するアクティブなアイテムを探す。
 * 見つかった場合は新規ロットを追加してそのアイテムを返す。なければ null。
 */
export const tryStackToActiveItem = async (
  barcode: string,
  values: ItemFormValues,
  userId: string,
  registrationId?: string,
): Promise<Item | null> => {
  const item = await findActiveItemByBarcode(barcode);
  // 前回の試行で作った自分自身には、まとめずに登録の続きをする
  if (!item || item.id === registrationId) return null;

  await createLot(
    userId,
    item.id,
    {
      units: values.units ?? 1,
      opened_remaining: values.opened_remaining ?? null,
      unit_price: values.unit_price ?? null,
      purchase_date: values.purchase_date || null,
      expiry_date: values.expiry_date || null,
      store_name: values.store_name ?? null,
    },
    registrationId && (await purchaseLotIdFor(registrationId, item.id)),
  );
  await saveEnteredWarranty(item.id, values);
  await syncItemAggregate(item.id);

  const { data: updated, error } = await supabase
    .from("items")
    .select("*")
    .eq("id", item.id)
    .single();
  if (error) throw error;
  return updated as Item;
};

/**
 * バーコードが一致するソフトデリート済みアイテムを復活させる。
 * 復活した場合は revived item を返す。なければ null。
 */
const tryReviveItem = async (
  barcode: string,
  values: ItemFormValues,
  userId: string,
  registrationId?: string,
): Promise<Item | null> => {
  const item = await findRevivableItemByBarcode(barcode);
  if (!item) return null;

  const revived = await reviveSoftDeletedItem(item.id);

  await createLot(
    userId,
    item.id,
    {
      units: values.units ?? 1,
      opened_remaining: values.opened_remaining ?? null,
      unit_price: values.unit_price ?? null,
      purchase_date: values.purchase_date || null,
      expiry_date: values.expiry_date || null,
      store_name: values.store_name ?? null,
    },
    registrationId && (await purchaseLotIdFor(registrationId, item.id)),
  );
  await saveEnteredWarranty(item.id, values);
  await syncItemAggregate(item.id);

  return values.warranty_until ? { ...revived, warranty_until: values.warranty_until } : revived;
};

interface CreateItemInput {
  values: ItemFormValues;
  forceNew?: boolean;
  /**
   * 登録 1 回ごとの UUID。失敗後の再試行でも同じ値を渡すと、アイテムとロットを二重に作らず
   * 前回の続きから登録する。新しいアイテムの ID にもなる。
   */
  registrationId?: string;
}

export const createItem = async ({
  values,
  forceNew = false,
  registrationId,
}: CreateItemInput): Promise<Item & { _revived?: boolean; _stacked?: boolean }> => {
  requireOnline();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  if (values.barcode) {
    if (!forceNew) {
      const stacked = await tryStackToActiveItem(
        values.barcode,
        values,
        userData.user.id,
        registrationId,
      );
      if (stacked) return { ...stacked, _stacked: true };

      const revived = await tryReviveItem(values.barcode, values, userData.user.id, registrationId);
      if (revived) return { ...revived, _revived: true };
    }
  }

  const normalized = normalizeCreateValues(values);
  const { data, error } = await supabase
    .from("items")
    .insert({
      ...normalized,
      ...(registrationId ? { id: registrationId } : {}),
      user_id: userData.user.id,
      // #752: mirrors the item_lots_set_opened_at DB trigger, which stamps
      // opened_at on INSERT when the lot is created already-open. This is a
      // brand-new item, so there's no prior state to transition from — a
      // non-null opened_remaining at creation time means "created already
      // open," and "now" is the only available approximation of when that
      // happened.
      opened_at: normalized.opened_remaining !== null ? new Date().toISOString() : null,
    })
    .select()
    .single();
  // 前回の試行でアイテムは作成済み（ロットの作成に失敗した、応答だけ失われた等）。
  const resuming = !!registrationId && error?.code === "23505";
  if (error && !resuming) throw error;

  const itemId = resuming ? registrationId : (data as Item).id;
  const lotValues = {
    units: values.units ?? 1,
    opened_remaining: values.opened_remaining ?? null,
    unit_price: values.unit_price ?? null,
    purchase_date: values.purchase_date || null,
    expiry_date: values.expiry_date || null,
    store_name: values.store_name ?? null,
  };
  const lot = await createLot(
    userData.user.id,
    itemId,
    lotValues,
    registrationId && (await purchaseLotIdFor(registrationId, itemId)),
  );
  if (!resuming) return data as Item;

  // 再試行の前に入力を直していても、最後の入力で保存する。
  const { error: lotError } = await supabase
    .from("item_lots")
    .update({ ...lotValues, purchased_units: lotValues.units })
    .eq("id", lot.id);
  if (lotError) throw lotError;
  const { units: _units, opened_remaining: _opened, expiry_date: _expiry, ...fields } = normalized;
  const { error: itemError } = await supabase.from("items").update(fields).eq("id", itemId);
  if (itemError) throw itemError;
  await syncItemAggregate(itemId);
  return fetchItem(itemId);
};

const updateItem = async (id: string, values: Partial<ItemFormValues>): Promise<Item> => {
  requireOnline();
  const { data, error } = await supabase
    .from("items")
    .update({ ...normalizeUpdateValues(values), updated_at: new Date().toISOString() })
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data as Item;
};

interface SoftDeleteItemInput {
  id: string;
  /** #494: 未指定の場合は理由なしでソフトデリートする（後方互換）。 */
  reason?: ItemDeletionReason;
}

const softDeleteItem = async ({ id, reason }: SoftDeleteItemInput): Promise<void> => {
  requireOnline();
  const { error } = await supabase
    .from("items")
    .update({ deleted_at: new Date().toISOString(), deletion_reason: reason ?? null })
    .eq("id", id);
  if (error) throw error;
};

/** 棚卸し（在庫確認）: `last_verified_at` を現在時刻で更新する (#375) */
const verifyItem = async (id: string): Promise<Item> => {
  requireOnline();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("items")
    .update({ last_verified_at: now, updated_at: now })
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data as Item;
};

/** ソフトデリートしたアイテムを元に戻す（`deleted_at` を解除する）。Undo用 (#478)。 */
export const restoreItem = async (id: string): Promise<void> => {
  requireOnline();
  const { error } = await supabase
    .from("items")
    .update({ deleted_at: null, deletion_reason: null, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
};

/** バーコードでアクティブなアイテムを検索する (新規登録画面でのスタック検出用) */
export const findActiveItemByBarcode = async (barcode: string): Promise<Item | null> => {
  const { data, error } = await supabase
    .from("items")
    .select("*")
    .in("barcode", barcodeVariants(barcode))
    .is("deleted_at", null)
    // 同じバーコードが複数あれば、フォームへ自動入力した商品（useBarcodeLookup）に揃える
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? (data as Item) : null;
};

/** バーコードが一致する、復活できる（廃棄記録ではない）アーカイブ済みアイテムを検索する */
const findRevivableItemByBarcode = async (barcode: string): Promise<Item | null> => {
  const { data, error } = await supabase
    .from("items")
    .select("*")
    .in("barcode", barcodeVariants(barcode))
    .not("deleted_at", "is", null)
    .or("deletion_reason.is.null,deletion_reason.neq.expired_waste")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? (data as Item) : null;
};

/**
 * 登録するとまとめ先になる既存アイテム（在庫なし・アーカイブ済みを含む）。
 * `createItem` と同じ順で探す（#1468）。
 */
export const findStackTargetByBarcode = async (barcode: string): Promise<Item | null> =>
  (await findActiveItemByBarcode(barcode)) ?? (await findRevivableItemByBarcode(barcode));

/** #735: リピート廃棄アラートの検知窓（直近この日数以内の expired_waste 削除を対象にする） */
const RECENT_EXPIRED_WASTE_WINDOW_DAYS = 90;
/** #735: この件数以上の直近 expired_waste 削除があれば警告表示の対象にする */
export const REPEAT_WASTE_ALERT_THRESHOLD = 2;

/**
 * 直近 `RECENT_EXPIRED_WASTE_WINDOW_DAYS` 日以内に `deletion_reason = 'expired_waste'` として
 * ソフトデリートされた、同一商品（バーコード一致 or 名前一致、大文字小文字は区別しない）の
 * 件数を数える (#735)。呼び出し側は2件以上を「リピート廃棄」として警告表示の対象にする。
 * バーコード・名前のどちらも空の場合は問い合わせを行わず 0 を返す。
 */
export const countRecentExpiredWaste = async (candidate: {
  name?: string;
  barcode?: string | null;
}): Promise<number> => {
  const trimmedName = candidate.name?.trim();
  const conditions: string[] = [];
  if (trimmedName)
    conditions.push(`name.ilike."${escapeOrFilterValue(escapeIlikeWildcards(trimmedName))}"`);
  if (candidate.barcode) conditions.push(`barcode.eq."${escapeOrFilterValue(candidate.barcode)}"`);
  if (conditions.length === 0) return 0;

  const since = new Date(
    Date.now() - RECENT_EXPIRED_WASTE_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const { count, error } = await supabase
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("deletion_reason", "expired_waste")
    .gte("deleted_at", since)
    .or(conditions.join(","));
  if (error) throw error;
  return count ?? 0;
};

/** カレンダー用: expiry_date を持つ、在庫が残っているアクティブアイテムのみ返す。
 *  ダッシュボード（`_auth.index.tsx` の `hideEmpty`/期限切れ件数集計）と同じ
 *  `units > 0` 基準に揃え、使い切り済みアイテムが期限切れ表示され続けないようにする (#707)。 */
const fetchItemsWithExpiry = async (): Promise<Item[]> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  // #622パターン: 1000件超のアイテムを持つユーザーで無言の切り捨てが起きないようページング。
  // expiry_date は同値になり得るため id をタイブレーカーにして決定的な順序を保つ。
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("items")
      .select("*")
      .is("deleted_at", null)
      .not("expiry_date", "is", null)
      .gt("units", 0)
      .order("expiry_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as Item[];
  });
};

/**
 * `ITEMS_KEY` にマッチする全てのキャッシュ済みリストに対し、`item` をそのリストの
 * フィルタ条件（category / storageLocation / search、`with-expiry` 種別）に基づいて
 * 反映する。一致しないリストには一切書き込まない（#435: フィルタ無視によるチラつき対策）。
 *
 * - 一致する → upsert（新規追加 or 更新）
 * - 元々キャッシュに存在していたが一致しなくなった → 除外
 * - 元々存在せず、かつ一致しない → 何もしない（新規作成時の誤挿入を防ぐ）
 */
export const applyItemToListCaches = (qc: QueryClient, item: Item) => {
  const listQueries = qc.getQueriesData<Item[]>({ queryKey: ITEMS_KEY });
  for (const [queryKey, cachedItems] of listQueries) {
    if (!Array.isArray(cachedItems) || !Array.isArray(queryKey)) continue;
    const [, rawFilters, rawSort] = queryKey;
    const sort = rawSort === "expiry_date" || rawSort === "purchase_date" ? rawSort : "created_at";

    if (rawFilters === "with-expiry") {
      const next =
        !item.deleted_at && item.expiry_date && item.units > 0
          ? upsertItemInListCache(cachedItems, item, "expiry_date")
          : cachedItems.filter((cached) => cached.id !== item.id);
      qc.setQueryData(queryKey, next);
      continue;
    }

    // アーカイブ済み一覧 (#419) は deleted_at 昇順ではなく降順ソートかつ「削除済みのみ」が
    // 対象なので、通常フィルタ判定を通さず専用ロジックで扱う。
    if (rawFilters === "deleted") {
      const next = item.deleted_at
        ? upsertItemInListCache(cachedItems, item, "created_at")
        : cachedItems.filter((cached) => cached.id !== item.id);
      qc.setQueryData(queryKey, next);
      continue;
    }

    const filters =
      rawFilters && typeof rawFilters === "object"
        ? (rawFilters as ItemQueryFilters)
        : ({} as ItemQueryFilters);

    if (matchesItemFilters(item, filters)) {
      qc.setQueryData(queryKey, upsertItemInListCache(cachedItems, item, sort));
    } else if (cachedItems.some((cached) => cached.id === item.id)) {
      qc.setQueryData(
        queryKey,
        cachedItems.filter((cached) => cached.id !== item.id),
      );
    }
  }
};

/**
 * 検索語はサーバーへ送らず、読み込んだ一覧を手元で絞り込む。ILIKE ではかなの種類や
 * 漢字の読みを吸収できないため。入力のたびの通信もなくなる。
 */
export const useItems = (
  { search, ...filters }: ItemFilters = {},
  sort: ItemSortKey = "created_at",
  options?: { enabled?: boolean },
) =>
  useQuery({
    queryKey: [...ITEMS_KEY, filters, sort],
    queryFn: () => fetchItems(filters, sort),
    select: search
      ? (items: Item[]) => items.filter((item) => matchesItemSearch(item, search))
      : undefined,
    staleTime: 30_000,
    enabled: options?.enabled,
  });

export const useItem = (id: string) =>
  useQuery({
    queryKey: [...ITEMS_KEY, id],
    queryFn: () => fetchItem(id),
    enabled: !!id,
  });

export const useCreateItem = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation(["common", "calendar", "items"]);
  return useMutation<Item & { _revived?: boolean; _stacked?: boolean }, Error, CreateItemInput>({
    mutationFn: createItem,
    onSuccess: async (data) => {
      const result = data as Item & { _revived?: boolean; _stacked?: boolean };

      applyItemToListCaches(qc, result);
      qc.setQueryData<Item>([...ITEMS_KEY, result.id], result);

      await qc.invalidateQueries({ queryKey: ITEMS_KEY, refetchType: "all" });
      if (result._stacked || result._revived) {
        await qc.invalidateQueries({ queryKey: LOTS_KEY, refetchType: "all" });
      }
      if (result._revived) {
        toast(t("calendar:reviveSuccess"), "success");
      }
    },
    onError: (error) => {
      toast(t(MUTATION_ERROR_MESSAGE_KEY[classifyMutationError(error)]), "error");
    },
  });
};

export const useUpdateItem = (id: string) => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: (values: Partial<ItemFormValues>) => updateItem(id, values),
    onSuccess: async (updatedItem) => {
      qc.setQueryData<Item>([...ITEMS_KEY, updatedItem.id], updatedItem);
      applyItemToListCaches(qc, updatedItem);

      await qc.invalidateQueries({ queryKey: ITEMS_KEY, refetchType: "all" });
    },
    onError: (error) => {
      toast(t(MUTATION_ERROR_MESSAGE_KEY[classifyMutationError(error)]), "error");
    },
  });
};

export const useSoftDeleteItem = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: softDeleteItem,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ITEMS_KEY, refetchType: "all" });
      // No success toast here — the caller (ItemDetailPage) shows an
      // Undo-capable toast via useUndoableAction instead (#478), which
      // would otherwise double up with this one.
    },
    onError: (error) => {
      toast(t(MUTATION_ERROR_MESSAGE_KEY[classifyMutationError(error)]), "error");
    },
  });
};

/** データエクスポート（#381）の履歴 CSV でアイテム名/カテゴリ/メモを解決するための
 *  軽量な一覧。`useItems` と異なり `deleted_at` でフィルタしない
 *  （過去に削除済みのアイテムの履歴行も名前を表示できるようにするため）。 */
interface ItemLookupForExport {
  id: string;
  name: string;
  category_id: string | null;
  notes: string | null;
  content_unit: string;
  content_amount: number;
}

const fetchItemsForExport = async (): Promise<ItemLookupForExport[]> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  // #622パターン: 1000件超のアイテムを持つユーザーで無言の切り捨てが起きないようページング。
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("items")
      .select("id, name, category_id, notes, content_unit, content_amount")
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as ItemLookupForExport[];
  });
};

export const useItemsForExport = () =>
  useQuery({
    queryKey: [...ITEMS_KEY, "export-lookup"],
    queryFn: fetchItemsForExport,
    staleTime: 60_000,
  });

export const useVerifyItem = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation(["common", "items"]);
  return useMutation({
    mutationFn: verifyItem,
    onSuccess: (updatedItem) => {
      qc.setQueryData<Item>([...ITEMS_KEY, updatedItem.id], updatedItem);
      applyItemToListCaches(qc, updatedItem);
      toast(t("items:verifySuccess"), "success");
    },
    onError: (error) => {
      toast(t(MUTATION_ERROR_MESSAGE_KEY[classifyMutationError(error)]), "error");
    },
  });
};

export const useItemsWithExpiry = () =>
  useQuery({
    queryKey: [...ITEMS_KEY, "with-expiry"],
    queryFn: fetchItemsWithExpiry,
    staleTime: 30_000,
  });

// --- Archived (soft-deleted) items view & restore (#419) ---

const DELETED_ITEMS_KEY = ["items", "deleted"] as const;

/** ソフトデリート済みアイテムを一覧取得する（アーカイブ済み一覧・復元UI用）。 */
const fetchDeletedItems = async (): Promise<Item[]> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  // #622パターン: 1000件超のソフトデリート済みアイテムを持つユーザーで
  // 無言の切り捨てが起きないようページング。deleted_at は同値になり得るため
  // id をタイブレーカーにして決定的な順序を保つ。
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("items")
      .select("*")
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as Item[];
  });
};

export const useDeletedItems = () =>
  useQuery({
    queryKey: DELETED_ITEMS_KEY,
    queryFn: fetchDeletedItems,
    staleTime: 30_000,
  });

export const useRestoreItem = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation(["common", "settings"]);
  return useMutation({
    mutationFn: restoreItem,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ITEMS_KEY, refetchType: "all" }),
        qc.invalidateQueries({ queryKey: DELETED_ITEMS_KEY, refetchType: "all" }),
      ]);
      toast(t("settings:restoreSuccess"), "success");
    },
    onError: (error) => {
      toast(t(MUTATION_ERROR_MESSAGE_KEY[classifyMutationError(error)]), "error");
    },
  });
};

interface DeleteItemPermanentlyInput {
  id: string;
  /** Storage `item-images` バケット内のオブジェクトキー。存在すればあわせて削除する。 */
  imagePath?: string | null;
  receiptPath?: string | null;
  warrantyPath?: string | null;
}

/**
 * アーカイブ済み（ソフトデリート済み）アイテムを完全に削除する（ハードデリート, #1099）。
 * 単一ユーザー・自己ホスト型のこのアプリではソフトデリートのみだと `items` / `item_lots` /
 * `consumption_logs` の行と Storage の画像が無期限に蓄積し続けるため、パージ手段を提供する。
 *
 * - `item_lots` / `consumption_logs` に加え、`recipe_items`（レシピの材料登録）・
 *   `floor_plan_item_placements`（間取りマップのピン）も `items` への FK が `on delete cascade`
 *   （docs/specs/database.md）のため、`items` 行の削除だけで自動的に削除される。個別の削除呼び出しは不要。
 *   （`shopping_list_items.linked_item_id` / `created_item_id` は `on delete set null` のため対象外）
 * - Storage の画像削除はDB行の削除が成功した後に行うベストエフォート処理。`removeItemImageFile`
 *   自体がエラーを握りつぶす設計（#564〜: 既存の差し替えフローと同じ方針）のため、ここでも
 *   画像削除の失敗でパージ全体を失敗扱いにはしない（孤立オブジェクトが残る可能性はあるが、
 *   DB行の削除が先に確定していることを優先する）。
 */
export const deleteItemPermanently = async ({
  id,
  imagePath,
  receiptPath,
  warrantyPath,
}: DeleteItemPermanentlyInput): Promise<void> => {
  requireOnline();
  const { error } = await supabase.from("items").delete().eq("id", id);
  if (error) throw error;

  for (const path of [imagePath, receiptPath, warrantyPath]) {
    if (path) await removeItemImageFile(path);
  }
};

export const useDeleteItemPermanently = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation(["common", "settings"]);
  return useMutation({
    mutationFn: deleteItemPermanently,
    onSuccess: async (_result, { id }) => {
      qc.removeQueries({ queryKey: [...ITEMS_KEY, id] });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ITEMS_KEY, refetchType: "all" }),
        qc.invalidateQueries({ queryKey: DELETED_ITEMS_KEY, refetchType: "all" }),
        // items 削除でDB側が cascade 削除する関連データのキャッシュも破棄する (#1251)
        qc.invalidateQueries({ queryKey: ["recipes"] }),
        qc.invalidateQueries({ queryKey: ["floor-plan-placements"] }),
        qc.invalidateQueries({ queryKey: ["item-lots"] }),
        qc.invalidateQueries({ queryKey: ["consumption-logs"] }),
        qc.invalidateQueries({ queryKey: ["consumption-logs-all"] }),
      ]);
      toast(t("settings:purgeItemSuccess"), "success");
    },
    onError: (error) => {
      toast(t(MUTATION_ERROR_MESSAGE_KEY[classifyMutationError(error)]), "error");
    },
  });
};

// --- Bulk operations (#359) ---

/** 複数アイテムの保管場所 / カテゴリを一括更新する。 */
export const bulkUpdateItems = async (
  ids: string[],
  values: Pick<Partial<ItemFormValues>, "category_id" | "storage_location_id">,
): Promise<void> => {
  requireOnline();
  if (ids.length === 0) return;
  const patch = { ...normalizeUpdateValues(values), updated_at: new Date().toISOString() };
  // #1314: 全選択時でも URL 長の上限を超えないよう ID を分割して更新する。
  for (const chunk of chunkArray(ids)) {
    if (hasOwn(values, "storage_location_id")) {
      // 別の場所へ移る行は、前の場所の写真に置いたピンも同時に消す（#1523）。
      // すでにその場所にある行のピンは残す。
      const locationId = values.storage_location_id || null;
      const moving = supabase
        .from("items")
        .update({ ...patch, storage_location_id: locationId, pin_x: null, pin_y: null })
        .in("id", chunk);
      const { error: moveError } = await (locationId === null
        ? moving.not("storage_location_id", "is", null)
        : moving.or(`storage_location_id.is.null,storage_location_id.neq.${locationId}`));
      if (moveError) throw moveError;
    }
    const { error } = await supabase.from("items").update(patch).in("id", chunk);
    if (error) throw error;
  }
};

/** 複数アイテムをソフトデリートする。 */
export const bulkSoftDeleteItems = async (
  ids: string[],
  reason?: ItemDeletionReason,
): Promise<void> => {
  requireOnline();
  if (ids.length === 0) return;
  const patch = { deleted_at: new Date().toISOString(), deletion_reason: reason ?? null };
  // #1314: 全選択時でも URL 長の上限を超えないよう ID を分割して更新する。
  for (const chunk of chunkArray(ids)) {
    const { error } = await supabase.from("items").update(patch).in("id", chunk);
    if (error) throw error;
  }
};

/** 複数アイテムを全消費（units=0）にする。ロットを削除して在庫を 0 にリセットする。
 *  consumption_logs への記録・ロット削除・在庫リセットは単一トランザクションの
 *  RPC（`bulk_consume_items`）にまとめており、途中失敗時も不整合を残さない（#743）。 */
export const bulkConsumeItems = async (ids: string[]): Promise<void> => {
  requireOnline();
  if (ids.length === 0) return;

  const { error } = await supabase.rpc("bulk_consume_items", { p_item_ids: ids });
  if (error) throw error;

  // 全消費（units=0）後、auto_reorder が有効なアイテムは買い物リストへ自動追加する (#353)。
  await Promise.all(ids.map((id) => maybeAutoReorder(id)));
};

export type BulkAction = "updateLocation" | "updateCategory" | "consume" | "delete";

interface BulkActionInput {
  action: BulkAction;
  ids: string[];
  /** updateLocation / updateCategory のときの対象ID（null = 未設定にする） */
  targetId?: string | null;
  /** delete のときの削除理由（#494） */
  reason?: ItemDeletionReason;
}

export const useBulkItemAction = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation(["common", "items"]);
  return useMutation({
    mutationFn: async ({ action, ids, targetId = null, reason }: BulkActionInput) => {
      switch (action) {
        case "updateLocation":
          await bulkUpdateItems(ids, { storage_location_id: targetId });
          break;
        case "updateCategory":
          await bulkUpdateItems(ids, { category_id: targetId });
          break;
        case "consume":
          await bulkConsumeItems(ids);
          break;
        case "delete":
          await bulkSoftDeleteItems(ids, reason);
          break;
      }
      return { action, count: ids.length };
    },
    onSuccess: async (_result, { action, ids }) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ITEMS_KEY, refetchType: "all" }),
        qc.invalidateQueries({ queryKey: LOTS_KEY, refetchType: "all" }),
        // bulkConsumeItems の auto_reorder トリガーで shopping_list_items が
        // 更新されることがあるため、買い物リストのキャッシュも更新する (#353)。
        qc.invalidateQueries({ queryKey: ["shopping"] }),
        // bulkConsumeItems は consumption_logs へも書き込むため、統計/エクスポート/
        // アイテム詳細の履歴タブが参照するキャッシュも更新する (#668)。
        qc.invalidateQueries({ queryKey: ["consumption-logs-all"] }),
        // ["consumption-logs-all"] だけではアイテム詳細の履歴タブが読む
        // ["consumption-logs", itemId] は更新されないため、個別にも invalidate する (#805)。
        ...(action === "consume"
          ? ids.map((itemId) => qc.invalidateQueries({ queryKey: ["consumption-logs", itemId] }))
          : []),
      ]);
      toast(t("items:bulkActionSuccess"), "success");
    },
    onError: (error) => {
      toast(t(MUTATION_ERROR_MESSAGE_KEY[classifyMutationError(error)]), "error");
    },
  });
};
