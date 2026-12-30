interface NotificationTarget {
  /** 通知に含まれるアイテム（重複なし）。 */
  itemIds: readonly string[];
  /** 賞味・消費期限の通知を含むか。 */
  hasExpiringItems: boolean;
}

/**
 * #671: 単一アイテムの通知はアイテム詳細へ、複数まとめての通知は期限カレンダーへ
 * ディープリンクする。カレンダー側は現状クエリパラメータでの日付指定に未対応
 * なので、画面自体への遷移とする。
 *
 * #1565: カレンダーに出るのは賞味・消費期限のある食品だけなので、開封後の目安や
 * 保証期限だけの通知はダッシュボードを開く。
 */
export const buildNotificationTargetUrl = ({
  itemIds,
  hasExpiringItems,
}: NotificationTarget): string => {
  if (itemIds.length === 1) return `/items/${itemIds[0]!}`;
  return hasExpiringItems ? "/calendar" : "/";
};
