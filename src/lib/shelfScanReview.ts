import type { QueryClient } from "@tanstack/react-query";

import type { ShelfScanMatchResult } from "@/lib/shelfScanMatch";

/**
 * 棚スキャンの確認の続き。未登録の候補を登録しに別の画面へ移ると確認画面は消えるため、残りの候補を
 * ここに預ける（撮り直すと AI の呼び出しがもう一度かかる）。端末には保存しない
 * （`NEVER_PERSISTED_QUERY_KEYS`）。
 */
const SHELF_SCAN_REVIEW_KEY = ["shelf-scan-review"] as const;

export const getShelfScanReview = (qc: QueryClient): ShelfScanMatchResult | undefined =>
  qc.getQueryData<ShelfScanMatchResult>(SHELF_SCAN_REVIEW_KEY);

export const saveShelfScanReview = (qc: QueryClient, review: ShelfScanMatchResult): void => {
  qc.setQueryData(SHELF_SCAN_REVIEW_KEY, review);
};

export const clearShelfScanReview = (qc: QueryClient): void =>
  qc.removeQueries({ queryKey: SHELF_SCAN_REVIEW_KEY });

/** 登録できた候補を1つ除く。確認の続きがあれば true（登録後はそこへ戻る）。 */
export const markShelfScanNameRegistered = (qc: QueryClient, name: string): boolean => {
  const review = getShelfScanReview(qc);
  const index = review?.possiblyUnregistered.indexOf(name) ?? -1;
  if (!review || index === -1) return false;
  saveShelfScanReview(qc, {
    ...review,
    possiblyUnregistered: review.possiblyUnregistered.toSpliced(index, 1),
  });
  return true;
};
