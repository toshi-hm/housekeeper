import { type ItemType, resolveItemType } from "../_shared/itemType.ts";

/** 期限接近通知の対象を絞り込むのに使う `items` の列（#1413）。 */
export interface ExpiringItemRow {
  item_type: ItemType | null;
  deleted_at: string | null;
  categories: { kind: ItemType | null } | null;
}

/**
 * 期限接近通知の対象へ絞り込む純関数。
 *
 * - #1413: アーカイブ・削除済み（`deleted_at` あり）の行は除外する。クエリ側でも
 *   `deleted_at is null` で絞っているが、通知が毎日出続ける不具合を防ぐため二重に確かめる。
 * - #937: 実効種別が `daily_goods` の行は除外する（日用品は期限の概念を持たない）。
 */
export const selectExpiringItems = <TRow extends ExpiringItemRow>(rows: readonly TRow[]): TRow[] =>
  rows.filter(
    (row) =>
      row.deleted_at === null &&
      resolveItemType(row.item_type, row.categories?.kind) !== "daily_goods",
  );
