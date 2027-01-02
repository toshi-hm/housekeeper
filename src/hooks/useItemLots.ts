import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { type AutoReorderChange, maybeAutoReorder, undoAutoReorder } from "@/lib/autoReorder";
import { ConcurrentUpdateError, OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabasePagination";
import { useToast } from "@/lib/toast-context";
import {
  computeConsumption,
  type ConsumeLotParams,
  getLotEffectiveExpiry,
  getLotRemainingAmount,
  type Item,
  type ItemLot,
  opensNextPack,
  roundFloat,
} from "@/types/item";

export const LOTS_KEY = ["item-lots"] as const;

/** 店舗名をトリムし、空文字は未設定（null）として正規化する（#697）。 */
const normalizeStoreName = (storeName: string | null | undefined): string | null => {
  if (storeName === null || storeName === undefined) return null;
  const trimmed = storeName.trim();
  return trimmed === "" ? null : trimmed;
};

const fetchLots = async (itemId: string): Promise<ItemLot[]> => {
  const { data, error } = await supabase
    .from("item_lots")
    .select("*")
    .eq("item_id", itemId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as ItemLot[];
};

type NewLotRow = Pick<
  ItemLot,
  "user_id" | "item_id" | "units" | "opened_remaining" | "unit_price"
> & {
  purchased_units: number;
  purchase_date: string | null;
  expiry_date: string | null;
  store_name: string | null;
};

/**
 * 前回の試行で作ったロットを、直した入力に揃える（#1595）。
 *
 * `purchased_units` は UPDATE しても DB のトリガーが元の値に戻すため、同じ ID で作り直す。
 * 作った後に消費・編集・冷凍などがあった（`updated_at` が進んだ）ロットは、その操作を
 * 取り消さないよう変えない。
 */
const reviseCreatedLot = async (existing: ItemLot, row: NewLotRow): Promise<ItemLot> => {
  const isSame =
    existing.units === row.units &&
    (existing.opened_remaining ?? null) === row.opened_remaining &&
    (existing.unit_price ?? null) === row.unit_price &&
    (existing.purchase_date ?? null) === row.purchase_date &&
    (existing.expiry_date ?? null) === row.expiry_date &&
    (existing.store_name ?? null) === row.store_name;
  if (isSame || existing.updated_at !== existing.created_at) return existing;

  const { data: removed, error: removeError } = await supabase
    .from("item_lots")
    .delete()
    .eq("id", existing.id)
    .eq("updated_at", existing.updated_at)
    .select("id");
  if (removeError) throw removeError;
  // 読んだ直後にほかの端末で消費などがあった。その操作を残す。
  if (!removed || removed.length === 0) return existing;

  // ここで失敗しても、次の再試行が同じ ID で作り直す。
  const { data, error } = await supabase
    .from("item_lots")
    .insert({ ...row, id: existing.id })
    .select()
    .single();
  if (error) throw error;
  return data as ItemLot;
};

export const createLot = async (
  userId: string,
  itemId: string,
  lot: {
    units: number;
    opened_remaining?: number | null;
    unit_price?: number | null;
    purchase_date?: string | null;
    expiry_date?: string | null;
    store_name?: string | null;
  },
  /**
   * 再送しても二重に作らないための決まった ID（#1404）。指定時、同じ ID のロットが
   * 既にあれば（一意制約違反 23505）新しく作らず、{@link reviseCreatedLot} で最後の入力に揃える。
   */
  lotId?: string,
): Promise<ItemLot> => {
  const row = {
    ...(lotId ? { id: lotId } : {}),
    user_id: userId,
    item_id: itemId,
    units: lot.units,
    purchased_units: lot.units,
    opened_remaining: lot.opened_remaining ?? null,
    unit_price: lot.unit_price ?? null,
    purchase_date: lot.purchase_date ?? null,
    expiry_date: lot.expiry_date ?? null,
    store_name: normalizeStoreName(lot.store_name),
  };
  const { data, error } = await supabase.from("item_lots").insert(row).select().single();
  if (error) {
    // 前回の試行でこのロットは作成済み（応答だけ失われた等）。upsert にすると
    // ON CONFLICT DO UPDATE が作成者変更の禁止トリガーに触れうるため、既存行を読み直す。
    if (lotId && error.code === "23505") {
      const { data: existing, error: existingError } = await supabase
        .from("item_lots")
        .select()
        .eq("id", lotId)
        .single();
      if (existingError) throw existingError;
      return reviseCreatedLot(existing as ItemLot, row);
    }
    throw error;
  }
  return data as ItemLot;
};

/**
 * 廃棄記録以外のソフトデリート品を復活させる。
 * 旧ロットは購入履歴として残し、残量だけをゼロにして再入荷分への混入を防ぐ。
 * expired_waste の行は廃棄時点の状態を保存するため、呼び出し元で復活対象から除く。
 */
export const reviveSoftDeletedItem = async (itemId: string): Promise<Item> => {
  const { error: clearLotsError } = await supabase
    .from("item_lots")
    .update({ units: 0, opened_remaining: null })
    .eq("item_id", itemId);
  if (clearLotsError) throw clearLotsError;

  const { data, error } = await supabase
    .from("items")
    .update({
      deleted_at: null,
      deletion_reason: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", itemId)
    .select()
    .single();
  if (error) throw error;
  return data as Item;
};

const updateLot = async (
  lotId: string,
  values: {
    units?: number;
    opened_remaining?: number | null;
    unit_price?: number | null;
    purchase_date?: string | null;
    expiry_date?: string | null;
    store_name?: string | null;
  },
  /** 数量・残量を変えるときに渡す。省略時は照合しない（在庫は書き換えない）。 */
  expected?: { units: number; opened_remaining: number | null },
): Promise<ItemLot> => {
  requireOnline();
  // Optimistic concurrency: only apply the update if the lot still has the
  // exact units/opened_remaining the caller's form was based on. Without this,
  // a concurrent consumption (another device, dashboard quick-consume, ...)
  // made while the edit form was open gets silently overwritten by this
  // stale snapshot — same class of lost update as consumeLot/
  // restoreLotConsumption guard against (#432, #762). See #825.
  let query = supabase
    .from("item_lots")
    .update({
      units: values.units,
      opened_remaining: values.opened_remaining,
      unit_price: values.unit_price,
      purchase_date: values.purchase_date,
      expiry_date: values.expiry_date,
      // undefined must stay undefined (dropped from the PostgREST payload) so
      // callers that omit store_name don't unintentionally wipe it out.
      store_name:
        values.store_name === undefined ? undefined : normalizeStoreName(values.store_name),
      updated_at: new Date().toISOString(),
    })
    .eq("id", lotId);
  if (expected) {
    query = query.eq("units", expected.units);
    query =
      expected.opened_remaining === null
        ? query.is("opened_remaining", null)
        : query.eq("opened_remaining", expected.opened_remaining);
  }

  const { data, error } = await query.select().maybeSingle();
  if (error) throw error;
  if (!data) throw new ConcurrentUpdateError();
  return data as ItemLot;
};

/**
 * 購入履歴（全ロット。在庫が尽きたロットも含む）のうち最も新しい購入日を返す。
 * 最新ロットに購入日が無ければ、日付を持つ直近のロットまでさかのぼる。
 * 全ロットが購入日なしなら null（#1318）。
 */
export const latestLotPurchaseDate = (
  lots: ReadonlyArray<{ purchase_date?: string | null }>,
): string | null => {
  let latest: string | null = null;
  for (const lot of lots) {
    const d = lot.purchase_date;
    if (d && (latest === null || d > latest)) latest = d;
  }
  return latest;
};

/** Recompute and update the item aggregate (units, expiry_date, opened_remaining, opened_at, purchase_date) from its lots. */
export const syncItemAggregate = async (
  itemId: string,
  { clearPurchaseDate = false }: { clearPurchaseDate?: boolean } = {},
): Promise<void> => {
  const [{ data: lots, error: lotsError }, { data: itemRow, error: itemError }] = await Promise.all(
    [
      supabase
        .from("item_lots")
        .select(
          "units, expiry_date, effective_expiry_date, frozen_at, opened_remaining, opened_at, purchase_date",
        )
        .eq("item_id", itemId),
      supabase.from("items").select("content_amount").eq("id", itemId).single(),
    ],
  );
  if (lotsError) throw lotsError;
  if (itemError) throw itemError;

  const rows = lots ?? [];
  const totalUnits = rows.reduce((sum, l) => sum + (l.units as number), 0);

  // Only lots with actual remaining stock should count toward the item's
  // aggregate expiry_date / opened_remaining, otherwise a depleted lot's
  // leftover expiry_date keeps the item showing up in the expiry calendar.
  const contentAmount = itemRow.content_amount as number;
  const activeRows = rows.filter(
    (l) =>
      getLotRemainingAmount(l.units as number, contentAmount, l.opened_remaining as number | null) >
      0,
  );

  const expiryDates = activeRows
    .map((l) => getLotEffectiveExpiry(l))
    .filter((d): d is string => d !== null);
  const earliestExpiry = expiryDates.length > 0 ? expiryDates.sort()[0] : null;

  // Aggregate opened_at (#752): the item-level "when was this opened"
  // reminder should reflect the *oldest* currently-open lot, matching the
  // "earliest expiry wins" logic above — a lot only counts if it's both
  // still active (has remaining stock) and currently open
  // (opened_remaining !== null; a sealed lot has no opened_at of its own
  // even if it was opened and fully consumed in the past, since
  // item_lots_set_opened_at clears opened_at back to null when a lot closes
  // out). Lots with no opened_at (never opened) are excluded before sorting.
  const openedAtDates = activeRows
    .filter((l) => l.opened_remaining !== null && !l.frozen_at)
    .map((l) => l.opened_at as string | null)
    .filter((d): d is string => d !== null);
  const earliestOpenedAt = openedAtDates.length > 0 ? openedAtDates.sort()[0] : null;

  // Aggregate opened_remaining/units: sum each lot's *actual* remaining
  // amount (getLotRemainingAmount already accounts for the opened package
  // within a lot) and re-derive a single (units, opened_remaining) pair that
  // reproduces that exact total via getLotRemainingAmount. Previously this
  // only kept opened_remaining when exactly one lot was open and fell back
  // to raw unit counts otherwise, which over-reported stock whenever two or
  // more lots were open at the same time (#438).
  let aggregateUnits = totalUnits;
  let aggregateOpenedRemaining: number | null = null;
  if (contentAmount > 0) {
    const totalRemaining = roundFloat(
      activeRows.reduce(
        (sum, l) =>
          sum +
          getLotRemainingAmount(
            l.units as number,
            contentAmount,
            l.opened_remaining as number | null,
          ),
        0,
      ),
    );
    const sealedUnits = Math.floor(roundFloat(totalRemaining / contentAmount));
    const openedAfter = roundFloat(totalRemaining - sealedUnits * contentAmount);
    if (openedAfter > 0) {
      aggregateUnits = sealedUnits + 1;
      aggregateOpenedRemaining = openedAfter;
    } else {
      aggregateUnits = sealedUnits;
    }
  }

  // #1318: 「購入順」ソートは items.purchase_date を使うため、再購入で新しい
  // ロットが増えたらその購入日へ追従させる。全ロットが購入日なしなら
  // 既存値を上書きしない（undefined は PostgREST のペイロードから除外される）。
  // 編集画面で購入日を消したときだけ、アイテム側も空にする（#1526）。
  const latestPurchase = latestLotPurchaseDate(rows as Array<{ purchase_date: string | null }>);

  const { error: updateError } = await supabase
    .from("items")
    .update({
      units: aggregateUnits,
      expiry_date: earliestExpiry,
      opened_remaining: aggregateOpenedRemaining,
      opened_at: earliestOpenedAt,
      purchase_date: latestPurchase ?? (clearPurchaseDate ? null : undefined),
      updated_at: new Date().toISOString(),
    })
    .eq("id", itemId);
  if (updateError) throw updateError;
};

/** 集計に失敗したときに、間を置いてやり直す間隔。 */
const AGGREGATE_RETRY_DELAYS_MS = [5_000, 30_000, 120_000];

/**
 * ロットの更新が終わった後の集計。ここで失敗しても在庫はすでに変わっているため、操作の失敗には
 * しない。失敗と伝えると、押し直しで二重に消費される（#1543）。集計は後からやり直す。
 */
export const syncItemAggregateAfterCommit = async (
  itemId: string,
  attempt = 0,
  onRecovered?: () => void,
): Promise<void> => {
  try {
    await syncItemAggregate(itemId);
    if (attempt > 0) onRecovered?.();
  } catch (error) {
    // oxlint-disable-next-line no-console
    console.warn("syncItemAggregate failed after the lot was updated", error);
    const delay = AGGREGATE_RETRY_DELAYS_MS[attempt];
    if (delay === undefined) return;
    setTimeout(() => void syncItemAggregateAfterCommit(itemId, attempt + 1, onRecovered), delay);
  }
};

export interface ConsumeLotResult extends ItemLot {
  /** True when the lot itself updated successfully but the consumption_logs
   *  insert failed (non-fatal — stock is already correct, but the history
   *  entry is missing). Callers should warn the user. See #441. */
  _logInsertFailed?: boolean;
  /**
   * The inserted consumption_logs row id, or null when the insert failed.
   * Callers that offer an Undo action need this to delete the exact log
   * entry on undo instead of guessing the most recent one (#478).
   */
  _logId?: string | null;
  /** 自動追加が買い物リストに加えた変更。元に戻すときに取り消す (#1470)。 */
  _autoReorder?: AutoReorderChange | null;
}

export const consumeLot = async ({
  lot,
  item,
  deltaAmount,
  note,
}: ConsumeLotParams): Promise<ConsumeLotResult> => {
  requireOnline();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  const virtual = {
    units: lot.units,
    content_amount: item.content_amount,
    content_unit: item.content_unit,
    opened_remaining: lot.opened_remaining ?? null,
  };
  const result = computeConsumption(virtual, deltaAmount);
  if (result.error) throw new Error(result.error);

  // Optimistic concurrency: only apply the update if the lot still has the
  // exact units/opened_remaining we based our calculation on. If another
  // request already consumed from this lot in the meantime, no row matches
  // and we surface a conflict instead of silently overwriting the other
  // request's update (lost update, #432).
  let query = supabase
    .from("item_lots")
    .update({
      units: result.units_after,
      opened_remaining: result.opened_remaining_after,
      // 開封中のパックを使い切って次を開けたら、開封日は今日になる。DB トリガーは
      // null <-> 非 null の遷移しか見ないため、ここで明示する。
      ...(opensNextPack(lot, result) ? { opened_at: new Date().toISOString() } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", lot.id)
    .eq("units", lot.units);
  query =
    lot.opened_remaining === null || lot.opened_remaining === undefined
      ? query.is("opened_remaining", null)
      : query.eq("opened_remaining", lot.opened_remaining);

  const { data, error } = await query.select().maybeSingle();
  if (error) throw error;
  if (!data) throw new ConcurrentUpdateError();

  const { data: logData, error: logError } = await supabase
    .from("consumption_logs")
    .insert({
      user_id: userData.user.id,
      item_id: lot.item_id,
      delta_amount: deltaAmount,
      delta_unit: item.content_unit,
      units_before: lot.units,
      units_after: result.units_after,
      opened_remaining_before: lot.opened_remaining ?? null,
      opened_remaining_after: result.opened_remaining_after,
      note: note ?? null,
    })
    .select("id")
    .single();
  if (logError) {
    // Non-fatal: stock is already updated. Surfaced via _logInsertFailed so
    // the caller can warn the user (#441).
    // oxlint-disable-next-line no-console
    console.warn("consumeLot: consumption_logs insert failed", logError);
  }

  await syncItemAggregateAfterCommit(lot.item_id);
  const autoReorder = await maybeAutoReorder(lot.item_id);

  return {
    ...(data as ItemLot),
    _logInsertFailed: !!logError,
    _logId: (logData as { id: string } | null)?.id ?? null,
    _autoReorder: autoReorder,
  };
};

export interface RestoreLotConsumptionParams {
  lotId: string;
  itemId: string;
  unitsBefore: number;
  openedRemainingBefore: number | null;
  /** ロットが消費前に持っていた opened_at。item_lots_set_opened_at トリガーは
   *  opened_remaining の null<->非null遷移で opened_at を自動的に書き換えるが、
   *  この関数のUPDATEで opened_at を明示的に指定しない限り、undo で
   *  opened_remaining を null から非null に戻す遷移も「新規開封」と誤認されて
   *  now() に上書きされてしまう。ここで明示的に渡すことで、トリガーはこの値を
   *  そのまま採用する（#752 セルフレビュー）。 */
  openedAtBefore: string | null;
  /** ロットが消費直後（undo対象の書き込み直後）に持っているはずの units。
   *  undo実行時にこの値と一致する行だけを対象にrestoreする（#762）。 */
  unitsAfter: number;
  /** 上記と同様、消費直後の opened_remaining。 */
  openedRemainingAfter: number | null;
  /** consumption_logs row id to delete, or null when none was recorded. */
  logId: string | null;
  /** この消費による買い物リストへの自動追加。在庫を戻したあとに取り消す (#1470)。 */
  autoReorder?: AutoReorderChange | null;
}

/**
 * Reverses a single lot consumption (as performed by `consumeLot` or the
 * expiry calendar's zero-out check) back to its pre-consumption state:
 * restores the lot's units/opened_remaining, deletes the corresponding
 * consumption_logs entry (if any), and resyncs the item aggregate.
 *
 * Shared by every "undo consume" flow (calendar, item consume page,
 * dashboard quick-consume) via `useUndoableAction` so the restore logic
 * lives in exactly one place (#478).
 *
 * Optimistic concurrency: only restores if the lot still has the exact
 * units/opened_remaining the original consumption left it with. If another
 * request already changed the lot in the meantime (another device, a second
 * consumption, ...), no row matches and we surface a conflict instead of
 * silently overwriting that other write with the stale pre-consumption
 * snapshot (lost update, same class of bug as #432 — see #762).
 */
export const restoreLotConsumption = async ({
  lotId,
  itemId,
  unitsBefore,
  openedRemainingBefore,
  openedAtBefore,
  unitsAfter,
  openedRemainingAfter,
  logId,
  autoReorder,
}: RestoreLotConsumptionParams): Promise<void> => {
  requireOnline();
  let query = supabase
    .from("item_lots")
    .update({
      units: unitsBefore,
      opened_remaining: openedRemainingBefore,
      opened_at: openedAtBefore,
      updated_at: new Date().toISOString(),
    })
    .eq("id", lotId)
    .eq("units", unitsAfter);
  query =
    openedRemainingAfter === null
      ? query.is("opened_remaining", null)
      : query.eq("opened_remaining", openedRemainingAfter);

  const { data, error } = await query.select().maybeSingle();
  if (error) throw error;
  if (!data) throw new ConcurrentUpdateError();

  if (logId) {
    const { error: logDeleteError } = await supabase
      .from("consumption_logs")
      .delete()
      .eq("id", logId);
    if (logDeleteError) throw logDeleteError;
  }

  await syncItemAggregateAfterCommit(itemId);
  await undoAutoReorder(itemId, autoReorder);
};

/** データエクスポート（#381）用: ユーザーの全ロットを軽量な列だけで取得する。
 *  購入履歴は専用テーブルを持たず（`docs/specs/features/consumption-purchase.md`）、
 *  各ロットの `purchase_date` を購入イベントとして扱う。 */
interface PurchaseLotForExport {
  id: string;
  origin_lot_id: string | null;
  item_id: string;
  purchased_units: number;
  purchase_date: string | null;
  store_name: string | null;
}

const fetchAllLots = async (): Promise<PurchaseLotForExport[]> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  // #663: 単一の無制限selectはPostgRESTの行数上限（デフォルト1000）超過時に静かに
  // 欠落するため、fetchAllLotsForValue（useStats.ts）と同様にページングする。
  // purchase_date は同値がありうるため id を tiebreaker にして安定した順序にする。
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("item_lots")
      .select("id, origin_lot_id, item_id, purchased_units, purchase_date, store_name")
      .order("purchase_date", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as PurchaseLotForExport[];
  });
};

export const useAllItemLots = () =>
  useQuery({
    queryKey: [...LOTS_KEY, "all"],
    queryFn: fetchAllLots,
    staleTime: 0,
  });

/** JSONバックアップ（#693）用: ユーザーの全ロットをロット単位のまま取得する。
 *  `fetchAllLots` は購入履歴CSV専用の軽量な列だけを持つため、バックアップの
 *  復元に必要な列（opened_remaining / unit_price / expiry_date）を別途取得する。 */
interface FullLotForExport {
  id: string;
  origin_lot_id: string | null;
  item_id: string;
  units: number;
  purchased_units: number;
  opened_remaining: number | null;
  unit_price: number | null;
  purchase_date: string | null;
  expiry_date: string | null;
  store_name: string | null;
  /** このロットの開封日時。JSONバックアップの往復対象（#974）。 */
  opened_at: string | null;
  frozen_at: string | null;
  thawed_at: string | null;
  freeze_days: number | null;
  thaw_days: number | null;
}

const fetchAllLotsFull = async (): Promise<FullLotForExport[]> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  // #663と同じ理由でページングする（PostgRESTのデフォルト行数上限対策）。
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("item_lots")
      .select(
        "item_id, units, purchased_units, opened_remaining, unit_price, purchase_date, expiry_date, store_name, opened_at, id, origin_lot_id, frozen_at, thawed_at, freeze_days, thaw_days",
      )
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as FullLotForExport[];
  });
};

export const useAllItemLotsFull = () =>
  useQuery({
    queryKey: [...LOTS_KEY, "all-full"],
    queryFn: fetchAllLotsFull,
    staleTime: 0,
  });

export const useItemLots = (itemId: string) =>
  useQuery({
    queryKey: [...LOTS_KEY, itemId],
    queryFn: () => fetchLots(itemId),
    enabled: !!itemId,
    staleTime: 30_000,
  });

/** 直近使用した店舗名（自ユーザー分、distinct・最新順・最大10件）をサジェストする（#697）。 */
const fetchStoreNameSuggestions = async (): Promise<string[]> => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("item_lots")
    .select("store_name")
    .not("store_name", "is", null)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;

  const seen = new Set<string>();
  const suggestions: string[] = [];
  for (const row of (data ?? []) as { store_name: string | null }[]) {
    const name = row.store_name;
    if (!name || seen.has(name)) continue;
    seen.add(name);
    suggestions.push(name);
    if (suggestions.length >= 10) break;
  }
  return suggestions;
};

export const useStoreNameSuggestions = () =>
  useQuery({
    queryKey: [...LOTS_KEY, "store-name-suggestions"],
    queryFn: fetchStoreNameSuggestions,
    staleTime: 5 * 60_000,
  });

export const useConsumeLot = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: consumeLot,
    onSuccess: async (data, variables) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: LOTS_KEY }),
        qc.invalidateQueries({ queryKey: ["items"] }),
        qc.invalidateQueries({ queryKey: ["consumption-logs", variables.lot.item_id] }),
        qc.invalidateQueries({ queryKey: ["consumption-logs-all"] }),
        // 消費で auto_reorder がトリガーされ shopping_list_items に自動追加される
        // ことがあるため、買い物リストのキャッシュも更新する (#353)。
        qc.invalidateQueries({ queryKey: ["shopping"] }),
      ]);
      if (data._logInsertFailed) toast(t("consumptionLogFailed"), "warning");
    },
    onError: (error) => {
      // 応答だけが失われて更新済みのことがある。古いロットのまま押し直させない（#1543）。
      void qc.invalidateQueries({ queryKey: LOTS_KEY });
      void qc.invalidateQueries({ queryKey: ["items"] });
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof ConcurrentUpdateError) toast(t("lotConflictError"), "error");
      // #832: consumeLot delegates to computeConsumption too, so a stale
      // preview (e.g. concurrent consumption elsewhere) can still throw
      // insufficientStock here even though callers normally pre-validate.
      // Mirrors the same branch in useConsumeItem's onError.
      else if (error instanceof Error && error.message === "insufficientStock")
        toast(t("insufficientStockError"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

/**
 * Creates a new lot for an item that currently has none, then resyncs the
 * item aggregate from it. Used by EditItemPage when a user increases `units`
 * on a lot-less item (units=0, no item_lots rows): writing units straight to
 * `items` there would desync it from the lot-based consumption flow, since
 * consume/undo and syncItemAggregate all operate on item_lots, not items
 * (#824).
 */
export const useCreateLot = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: async ({
      itemId,
      values,
    }: {
      itemId: string;
      values: {
        units: number;
        opened_remaining?: number | null;
        unit_price?: number | null;
        purchase_date?: string | null;
        expiry_date?: string | null;
        store_name?: string | null;
      };
    }) => {
      requireOnline();
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) throw new Error("Not authenticated");
      const lot = await createLot(userData.user.id, itemId, values);
      await syncItemAggregate(itemId);
      return lot;
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: LOTS_KEY }),
        qc.invalidateQueries({ queryKey: ["items"] }),
      ]);
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};

export const useUpdateLot = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: async ({
      lotId,
      itemId,
      values,
      expected,
      clearPurchaseDate,
    }: {
      lotId: string;
      itemId: string;
      values: {
        units?: number;
        opened_remaining?: number | null;
        unit_price?: number | null;
        purchase_date?: string | null;
        expiry_date?: string | null;
        store_name?: string | null;
      };
      /** #825: the lot's units/opened_remaining as read when the edit form was
       *  opened, used as an optimistic-concurrency guard (see updateLot). */
      expected?: { units: number; opened_remaining: number | null };
      /** 入力済みの購入日を消したとき true。アイテム側に残る購入日も消す（#1526）。 */
      clearPurchaseDate?: boolean;
    }) => {
      const updated = await updateLot(lotId, values, expected);
      await syncItemAggregate(itemId, { clearPurchaseDate });
      return updated;
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: LOTS_KEY }),
        qc.invalidateQueries({ queryKey: ["items"] }),
      ]);
    },
    onError: (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof ConcurrentUpdateError) toast(t("lotConflictError"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};
