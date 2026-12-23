import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { LOTS_KEY } from "@/hooks/useItemLots";
import { ConcurrentUpdateError, OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabasePagination";
import { useToast } from "@/lib/toast-context";
import { freezingDurationSchema, type ItemLot } from "@/types/item";
import type { Database } from "@/types/supabase";

export type FreezingEvent = Database["public"]["Tables"]["lot_freezing_events"]["Row"];
/** LOTS_KEY 配下に置き、別端末のロット変更（Realtime）でも履歴を取り直す。 */
export const FREEZING_KEY = [...LOTS_KEY, "freezing-events"] as const;

export interface SetLotFreezingParams {
  lot: ItemLot;
  action: "frozen" | "thawed";
  freezeDays: number;
  thawDays: number;
  /** 対象の点数。省略または全点数ならロット全体、少なければロットを分ける（#1447）。 */
  units?: number;
}

export const setLotFreezing = async ({
  lot,
  action,
  freezeDays,
  thawDays,
  units = lot.units,
}: SetLotFreezingParams) => {
  requireOnline();
  const args = {
    p_lot_id: lot.id,
    p_action: action,
    p_expected_updated_at: lot.updated_at,
    p_freeze_days: freezingDurationSchema.parse(freezeDays),
    p_thaw_days: freezingDurationSchema.parse(thawDays),
  };
  const { data, error } =
    units === lot.units
      ? await supabase.rpc("set_lot_freezing", args)
      : await supabase.rpc("set_partial_lot_freezing", { ...args, p_units: units });
  if (error?.code === "40001") throw new ConcurrentUpdateError();
  if (error) throw error;
  return data;
};

const fetchFreezingEvents = async (lotId?: string): Promise<FreezingEvent[]> =>
  fetchAllPages(async (from, to) => {
    let query = supabase.from("lot_freezing_events").select("*");
    if (lotId) query = query.eq("lot_id", lotId);
    const { data, error } = await query
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return data ?? [];
  });

export const useFreezingEvents = (lotId?: string, enabled = true) =>
  useQuery({
    queryKey: [...FREEZING_KEY, lotId ?? "all"],
    queryFn: () => fetchFreezingEvents(lotId),
    enabled,
  });

/** Count purchased food lots, never thaw events, repeated freezes or parts of a split lot. */
export const countRescuedLots = (
  events: Pick<FreezingEvent, "lot_id" | "origin_lot_id" | "action">[],
): number =>
  new Set(
    events
      .filter((event) => event.action === "frozen")
      .map((event) => event.origin_lot_id ?? event.lot_id),
  ).size;

export const useSetLotFreezing = () => {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation("common");
  return useMutation({
    mutationFn: setLotFreezing,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: LOTS_KEY }),
        qc.invalidateQueries({ queryKey: ["items"] }),
      ]);
    },
    onError: async (error) => {
      if (error instanceof OfflineError) toast(t("offlineError"), "error");
      else if (error instanceof ConcurrentUpdateError) {
        toast(t("lotConflictError"), "error");
        await Promise.all([
          qc.invalidateQueries({ queryKey: LOTS_KEY }),
          qc.invalidateQueries({ queryKey: ["items"] }),
        ]);
      } else toast(t("unknownError"), "error");
    },
  });
};
