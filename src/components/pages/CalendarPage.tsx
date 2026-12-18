import { CalendarDays } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { ExpiryCheckItem } from "@/components/molecules/ExpiryCheckItem";
import { ExpiryCalendar } from "@/components/organisms/ExpiryCalendar";
import { Button } from "@/components/ui/button";
import { calendarCheckCutoff } from "@/types/calendar";
import { type Category, dropExpiryForDailyGoods, type Item } from "@/types/item";

/**
 * #1388: 消費で在庫数や期限が変わったら行を作り直し、チェック表示を戻す。
 * 同じアイテムに期限の近いロットが残っていれば、続けてチェックできる。
 */
const checkItemKey = (item: Item): string =>
  `${item.id}:${item.units}:${item.opened_remaining ?? ""}:${item.expiry_date ?? ""}`;

interface CalendarPageProps {
  items: Item[];
  categories: Category[];
  isLoading: boolean;
  isError?: boolean;
  onRetry?: () => void;
  warningDays?: number;
  onCheck: (item: Item) => Promise<boolean | void>;
  onUndo: (lotId: string) => Promise<void>;
  pendingRemovals: { lotId: string; itemId: string; itemName: string }[];
}

export const CalendarPage = ({
  items: rawItems,
  categories,
  isLoading,
  isError = false,
  onRetry,
  warningDays,
  onCheck,
  onUndo,
  pendingRemovals,
}: CalendarPageProps) => {
  const { t } = useTranslation("calendar");
  const { t: tc } = useTranslation("common");
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const categoryById = Object.fromEntries(categories.map((c) => [c.id, c]));

  // 既存カテゴリを後から日用品へ切り替えた場合、食料品時代に入力された
  // expiry_date が DB に残ったままになる。ダッシュボードは dropExpiryForDailyGoods
  // で表示用に落としているため、期限カレンダー側でも同じ処理を適用して一貫させる
  // （#937）。
  const items = dropExpiryForDailyGoods(rawItems, categoryById);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const weekLater = new Date(today);
  weekLater.setDate(today.getDate() + 7);
  // #1387: 月末の週は「今週」欄が翌月にかかるため、チェックで消費できる範囲
  // （useCalendarConsume と同じ calendarCheckCutoff）を上限にする。
  const checkCutoff = calendarCheckCutoff(today);

  const expired: Item[] = [];
  const thisWeek: Item[] = [];
  const thisMonth: Item[] = [];

  for (const item of items) {
    if (!item.expiry_date) continue;
    const [y, m, d] = item.expiry_date.split("-").map(Number) as [number, number, number];
    const exp = new Date(y, m - 1, d);

    if (exp < today) {
      expired.push(item);
    } else if (exp <= weekLater) {
      thisWeek.push(item);
    } else if (exp <= checkCutoff) {
      thisMonth.push(item);
    }
  }

  if (isLoading) {
    return (
      <div className="flex min-h-[200px] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t("title")}</h1>
      {pendingRemovals.length > 0 && (
        <div className="rounded-lg border border-yellow-300 bg-yellow-50 p-4 text-sm text-yellow-800">
          <p className="mb-2 font-medium">{t("pendingRemovalMessage")}</p>
          <div className="flex flex-wrap gap-2">
            {pendingRemovals.map(({ lotId, itemName }) => (
              <button
                key={lotId}
                type="button"
                onClick={() => {
                  // useCalendarConsume's onUndo already shows a specific
                  // offline/unknown-error toast on failure and keeps the
                  // entry pending for retry — avoid a redundant second toast
                  // here.
                  onUndo(lotId).catch(() => {});
                }}
                className="rounded-md border border-yellow-400 bg-yellow-50 px-2 py-2 text-xs font-medium text-yellow-800 hover:bg-yellow-100"
              >
                {t("undo")} ({itemName})
              </button>
            ))}
          </div>
        </div>
      )}
      {isError && (
        <div
          role="alert"
          className="space-y-4 rounded-lg border border-destructive p-4 text-center text-destructive"
        >
          <p className="text-sm">{tc("unknownError")}</p>
          {onRetry && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              {tc("retry")}
            </Button>
          )}
        </div>
      )}
      {!isError && items.length === 0 && (
        <div className="py-12 text-center text-muted-foreground">
          <CalendarDays className="mx-auto mb-4 h-12 w-12 opacity-30" />
          <p className="text-sm font-medium">{t("noItems")}</p>
          <p className="mt-2 text-xs">{t("noItemsHint")}</p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="rounded-lg border p-4">
            <h2 className="mb-2 text-sm font-semibold text-destructive">{t("expired")}</h2>
            {expired.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("noExpired")}</p>
            ) : (
              <div className="space-y-2">
                {expired.map((item) => (
                  <ExpiryCheckItem
                    key={checkItemKey(item)}
                    item={item}
                    categoryColor={
                      item.category_id ? (categoryMap.get(item.category_id)?.color ?? null) : null
                    }
                    onCheck={onCheck}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg border p-4">
            <h2 className="mb-2 text-sm font-semibold text-yellow-600">{t("thisWeek")}</h2>
            {thisWeek.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("noThisWeek")}</p>
            ) : (
              <div className="space-y-2">
                {thisWeek.map((item) => (
                  <ExpiryCheckItem
                    key={checkItemKey(item)}
                    item={item}
                    categoryColor={
                      item.category_id ? (categoryMap.get(item.category_id)?.color ?? null) : null
                    }
                    onCheck={onCheck}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="rounded-lg border p-4">
          <h2 className="mb-2 text-sm font-semibold">{t("thisMonth")}</h2>
          {thisMonth.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("noThisMonth")}</p>
          ) : (
            <div className="space-y-2">
              {thisMonth.map((item) => (
                <ExpiryCheckItem
                  key={checkItemKey(item)}
                  item={item}
                  categoryColor={
                    item.category_id ? (categoryMap.get(item.category_id)?.color ?? null) : null
                  }
                  onCheck={onCheck}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <ExpiryCalendar
        items={items}
        categories={categories}
        warningDays={warningDays}
        labels={{
          close: t("close"),
          noItemsOnDate: t("noItemsOnDate"),
          expiryItemsOnDate: (date) => t("expiryItemsOnDate", { date }),
          legendExpired: t("legendExpired"),
          legendSoon: t("legendSoon"),
          legendOk: t("legendOk"),
        }}
      />
    </div>
  );
};
