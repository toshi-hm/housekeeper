import type { AutoReorderChange } from "@/lib/autoReorder";

export interface PendingLotRemoval {
  lotId: string;
  itemId: string;
  itemName: string;
  units: number;
  openedRemaining: number | null;
  /** ロットがゼロ化される前に持っていた opened_at。undo時に復元する（#752）。 */
  openedAt: string | null;
  logId: string | null;
  /** この消費による買い物リストへの自動追加。undo時に取り消す (#1470)。 */
  autoReorder?: AutoReorderChange | null;
}

export const computeCalendarDelta = (
  units: number,
  openedRemaining: number | null,
  contentAmount: number,
): number => {
  if (openedRemaining !== null) {
    return Math.max(0, units - 1) * contentAmount + openedRemaining;
  }
  return units * contentAmount;
};

/**
 * 期限カレンダーで「チェック（使い切り）」の対象にするロットの期限の上限（#1387）。
 * 「今週」欄は今日から 7 日以内、「今月」欄は月末までを表示するため、その遅い方を
 * 上限にする。月末の週に「今週」欄へ出る翌月初めの期限のロットも消費できるようにする。
 * `today` はローカル時刻の 0 時を渡す。
 */
export const calendarCheckCutoff = (today: Date): Date => {
  const weekLater = new Date(today);
  weekLater.setDate(today.getDate() + 7);
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  return weekLater > monthEnd ? weekLater : monthEnd;
};
