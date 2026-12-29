import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { consumeLot as consumeLotFn, LOTS_KEY, restoreLotConsumption } from "@/hooks/useItemLots";
import { type AutoReorderChange, maybeAutoReorder, undoAutoReorder } from "@/lib/autoReorder";
import { ConcurrentUpdateError, OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast-context";
import {
  computeConsumption,
  type ConsumeParams,
  getLotRemainingAmount,
  getQuickConsumeAmount,
  isLotDepleted,
  type Item,
  opensNextPack,
} from "@/types/item";

/**
 * #752: mirrors the item_lots_set_opened_at DB trigger for the "direct"
 * no-lots-yet fallback path below, which writes to `items` directly and so
 * never goes through that trigger. Only the null <-> non-null transition of
 * opened_remaining changes opened_at; a non-null -> non-null change (partial
 * consumption of an already-open item) leaves the original opened_at as-is.
 */
const computeOpenedAtTransition = (
  openedRemainingBefore: number | null,
  openedRemainingAfter: number | null,
  openedAtBefore: string | null,
): string | null => {
  if (openedRemainingAfter !== null && openedRemainingBefore === null) {
    return new Date().toISOString();
  }
  if (openedRemainingAfter === null && openedRemainingBefore !== null) {
    return null;
  }
  return openedAtBefore;
};

/**
 * Enough information to reverse a `consumeItem` call. Two shapes depending
 * on which path was taken internally: a lot was found and consumed from
 * ("lot"), or the item had no lots yet and its aggregate row was updated
 * directly ("direct"). See `undoConsumeItem` (#478).
 */
export type ConsumeItemUndo =
  | {
      kind: "lot";
      itemId: string;
      lotId: string;
      unitsBefore: number;
      openedRemainingBefore: number | null;
      /** ロットが消費前に持っていた opened_at。undo時にそのまま復元する
       *  （#752 セルフレビュー — 参照: RestoreLotConsumptionParams.openedAtBefore）。 */
      openedAtBefore: string | null;
      unitsAfter: number;
      openedRemainingAfter: number | null;
      logId: string | null;
      autoReorder?: AutoReorderChange | null;
    }
  | {
      kind: "direct";
      itemId: string;
      unitsBefore: number;
      openedRemainingBefore: number | null;
      openedAtBefore: string | null;
      /** 消費直後の units / opened_remaining。undo 時に楽観的排他制御の照合に使う (#1216)。 */
      unitsAfter: number;
      openedRemainingAfter: number | null;
      logId: string | null;
      autoReorder?: AutoReorderChange | null;
    };

interface ConsumeItemResult extends Item {
  _logInsertFailed?: boolean;
  _undo: ConsumeItemUndo;
}

/** Consume from a single-lot item (backward compat path). */
export const consumeItem = async ({
  item,
  deltaAmount: requestedDelta,
  note,
  clampToLotRemaining,
}: ConsumeParams): Promise<ConsumeItemResult> => {
  requireOnline();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error("Not authenticated");

  // Find the lot expiring soonest (FEFO), matching the expiry-calendar's
  // consume order, so the "quick consume" shortcut doesn't leave
  // soon-to-expire stock behind in favor of newer purchases (#446).
  const { data: lots, error: lotsError } = await supabase
    .from("item_lots")
    .select("*")
    .eq("item_id", item.id)
    .order("effective_expiry_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  if (lotsError) throw lotsError;

  let logInsertFailed = false;
  let undoInfo: ConsumeItemUndo;

  // 使い切り済み（残量0）のロットは消費できないため飛ばし、次に期限の近いロットを使う。
  // 全ロットが使い切り済みなら先頭ロットで消費を試み、在庫不足エラーに任せる。
  const targetLot =
    lots && lots.length > 0
      ? (lots.find((l) => !isLotDepleted(l.units, l.opened_remaining ?? null)) ?? lots[0])
      : undefined;
  // #1300: 「1点使う」では、選ばれたロットの残量が1パック未満でも在庫不足にせず使い切る。
  const deltaAmount =
    clampToLotRemaining && targetLot
      ? getQuickConsumeAmount(
          getLotRemainingAmount(
            targetLot.units,
            item.content_amount,
            targetLot.opened_remaining ?? null,
          ),
          requestedDelta,
        )
      : requestedDelta;
  if (targetLot) {
    const lotResult = await consumeLotFn({ lot: targetLot, item, deltaAmount, note });
    logInsertFailed = !!lotResult._logInsertFailed;
    undoInfo = {
      kind: "lot",
      itemId: item.id,
      lotId: targetLot.id,
      unitsBefore: targetLot.units,
      openedRemainingBefore: targetLot.opened_remaining ?? null,
      openedAtBefore: targetLot.opened_at ?? null,
      unitsAfter: lotResult.units,
      openedRemainingAfter: lotResult.opened_remaining ?? null,
      logId: lotResult._logId ?? null,
      autoReorder: lotResult._autoReorder ?? null,
    };
  } else {
    // Fallback: no lots exist yet → update items table directly and create log
    const result = computeConsumption(item, deltaAmount);
    if (result.error) throw new Error(result.error);

    const openedAtAfter = opensNextPack(item, result)
      ? new Date().toISOString()
      : computeOpenedAtTransition(
          item.opened_remaining ?? null,
          result.opened_remaining_after,
          item.opened_at ?? null,
        );
    // #911: optimistic concurrency, mirroring consumeLot/updateLot/
    // restoreLotConsumption in useItemLots.ts. Only apply the update if the
    // item still has the exact units/opened_remaining our computeConsumption
    // call above was based on. Without this guard, a concurrent consumption
    // of this same lot-less item (another device, dashboard quick-consume vs.
    // the detail page, ...) made in between the read and this write gets
    // silently overwritten by this stale snapshot (lost update).
    let updateQuery = supabase
      .from("items")
      .update({
        units: result.units_after,
        opened_remaining: result.opened_remaining_after,
        opened_at: openedAtAfter,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id)
      .eq("units", item.units);
    updateQuery =
      item.opened_remaining === null || item.opened_remaining === undefined
        ? updateQuery.is("opened_remaining", null)
        : updateQuery.eq("opened_remaining", item.opened_remaining);

    const { data: updateData, error: updateError } = await updateQuery.select().maybeSingle();
    if (updateError) throw updateError;
    if (!updateData) throw new ConcurrentUpdateError();

    const { data: logData, error: logError } = await supabase
      .from("consumption_logs")
      .insert({
        user_id: userData.user.id,
        item_id: item.id,
        delta_amount: deltaAmount,
        delta_unit: item.content_unit,
        units_before: item.units,
        units_after: result.units_after,
        opened_remaining_before: item.opened_remaining ?? null,
        opened_remaining_after: result.opened_remaining_after,
        note: note ?? null,
      })
      .select("id")
      .single();
    if (logError) {
      // Non-fatal: stock is already updated. Surfaced via logInsertFailed
      // so the caller can warn the user (#441).
      // oxlint-disable-next-line no-console
      console.warn("consumeItem: consumption_logs insert failed", logError);
      logInsertFailed = true;
    }
    // Skip syncItemAggregate: no lots exist, so it would reset items to units=0
    undoInfo = {
      kind: "direct",
      itemId: item.id,
      unitsBefore: item.units,
      openedRemainingBefore: item.opened_remaining ?? null,
      openedAtBefore: item.opened_at ?? null,
      unitsAfter: result.units_after,
      openedRemainingAfter: result.opened_remaining_after,
      logId: (logData as { id: string } | null)?.id ?? null,
    };

    // consumeLotFn (the other branch) already calls this internally; this
    // fallback path bypasses consumeLotFn entirely, so it must call it too
    // or auto_reorder never fires for lot-less items (#733).
    undoInfo.autoReorder = await maybeAutoReorder(item.id);
  }

  const { data: updated, error } = await supabase
    .from("items")
    .select("*")
    .eq("id", item.id)
    .single();
  if (error) {
    // 消費は終わっている。失敗と伝えると、押し直しで二重に消費される（#1543）。
    // oxlint-disable-next-line no-console
    console.warn("consumeItem: failed to re-read the item", error);
  }
  const latest: Item =
    (updated as Item | null) ??
    (undoInfo.kind === "direct"
      ? { ...item, units: undoInfo.unitsAfter, opened_remaining: undoInfo.openedRemainingAfter }
      : item);
  return { ...latest, _logInsertFailed: logInsertFailed, _undo: undoInfo };
};

/** Reverses a `consumeItem` call using the `_undo` metadata it returned (#478). */
export const undoConsumeItem = async (undo: ConsumeItemUndo): Promise<void> => {
  if (undo.kind === "lot") {
    await restoreLotConsumption({
      lotId: undo.lotId,
      itemId: undo.itemId,
      unitsBefore: undo.unitsBefore,
      openedRemainingBefore: undo.openedRemainingBefore,
      openedAtBefore: undo.openedAtBefore,
      unitsAfter: undo.unitsAfter,
      openedRemainingAfter: undo.openedRemainingAfter,
      logId: undo.logId,
      autoReorder: undo.autoReorder,
    });
    return;
  }

  requireOnline();
  // #1216: 消費後に別の消費/更新が入っていた場合に古い値で上書きしないよう、
  // 消費直後の units / opened_remaining が一致するときだけ戻す。
  let restoreQuery = supabase
    .from("items")
    .update({
      units: undo.unitsBefore,
      opened_remaining: undo.openedRemainingBefore,
      opened_at: undo.openedAtBefore,
      updated_at: new Date().toISOString(),
    })
    .eq("id", undo.itemId)
    .eq("units", undo.unitsAfter);
  restoreQuery =
    undo.openedRemainingAfter === null
      ? restoreQuery.is("opened_remaining", null)
      : restoreQuery.eq("opened_remaining", undo.openedRemainingAfter);
  const { data: restored, error } = await restoreQuery.select().maybeSingle();
  if (error) throw error;
  if (!restored) throw new ConcurrentUpdateError();

  if (undo.logId) {
    const { error: logDeleteError } = await supabase
      .from("consumption_logs")
      .delete()
      .eq("id", undo.logId);
    if (logDeleteError) throw logDeleteError;
  }
  await undoAutoReorder(undo.itemId, undo.autoReorder);
};

export const useConsumeItem = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: consumeItem,
    onSuccess: async (data) => {
      qc.setQueryData(["items", data.id], data);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["items"] }),
        qc.invalidateQueries({ queryKey: LOTS_KEY }),
        qc.invalidateQueries({ queryKey: ["consumption-logs", data.id] }),
        qc.invalidateQueries({ queryKey: ["consumption-logs-all"] }),
        // #649: consumeItem は内部で consumeLot 経由の maybeAutoReorder を
        // 呼びうるため、useConsumeLot/一括消費と同様に買い物リストのキャッシュも
        // 無効化する（#353）。
        qc.invalidateQueries({ queryKey: ["shopping"] }),
      ]);
      if (data._logInsertFailed) toast(t("consumptionLogFailed"), "warning");
    },
    onError: (error) => {
      void qc.invalidateQueries({ queryKey: ["items"] });
      void qc.invalidateQueries({ queryKey: LOTS_KEY });
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof ConcurrentUpdateError) toast(t("lotConflictError"), "error");
      // #832: computeConsumption throws Error("insufficientStock") when the
      // requested delta exceeds available stock (e.g. dashboard quick-consume
      // on a partially-opened item). Surface this distinctly instead of the
      // generic unknownError message.
      else if (error instanceof Error && error.message === "insufficientStock")
        toast(t("insufficientStockError"), "error");
      else toast(t("unknownError"), "error");
    },
  });
};
