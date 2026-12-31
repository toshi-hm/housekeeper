export interface UsedUpFields {
  units: number;
  opened_remaining: number | null;
  deleted_at: string | null;
  deletion_reason: string | null;
}

/**
 * アイテムを使い切った日時。使い切っていなければ null。
 *
 * ソフトデリートは在庫数を変えないため、在庫が残ったまま消えたアイテムは、理由が「使い切った」
 * （consumed）のときだけ、消した日に使い切ったとみなす。廃棄や自動アーカイブを「使い切った」と
 * 答えないためで、最後に一部を使った日（lastConsumedAt）は使い切った日ではない。
 */
export const getUsedUpAt = (item: UsedUpFields, lastConsumedAt: string): string | null => {
  const isEmpty = item.units <= 0 && (item.opened_remaining ?? 0) <= 0;
  if (isEmpty) return lastConsumedAt;
  return item.deletion_reason === "consumed" ? item.deleted_at : null;
};
