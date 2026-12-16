import { useTranslation } from "react-i18next";

import { useMenuRange } from "@/hooks/useMenus";
import { addDaysToKey, formatMenuDate } from "@/lib/menuFormat";
import type { Item } from "@/types/item";

import { DailyMenuShopping } from "./DailyMenuShopping";

/** まとめて買い物リストへ入れる期間の日数（v1 は固定。#1350） */
export const WEEKLY_MENU_SHOPPING_DAYS = 7;

interface WeeklyMenuShoppingProps {
  /** 期間の初日（YYYY-MM-DD、JST の今日） */
  startDate: string;
  /** 在庫アイテム（未アーカイブ） */
  items: Item[];
  /** 在庫一覧を取得済みか */
  itemsLoaded: boolean;
}

/**
 * 今日から 7 日分の献立の不足食材をまとめて買い物リストへ追加するボタンとシート（#1350、agent-menu.md §2.1）。
 * 判定は 1 日分（DailyMenuShopping）と同じで、日をまたいで同じ在庫を使う場合も合算する。
 * 献立の取得中・取得失敗時・候補が 0 件のときは何も表示しない（日表示の操作を妨げない）。
 */
export const WeeklyMenuShopping = ({ startDate, items, itemsLoaded }: WeeklyMenuShoppingProps) => {
  const { t, i18n } = useTranslation("menu");
  const endDate = addDaysToKey(startDate, WEEKLY_MENU_SHOPPING_DAYS - 1);
  const { data: recipes } = useMenuRange(startDate, endDate);

  if (!recipes || recipes.length === 0) return null;

  const range = {
    from: formatMenuDate(startDate, i18n.language),
    to: formatMenuDate(endDate, i18n.language),
  };

  return (
    <DailyMenuShopping
      date={startDate}
      recipes={recipes}
      items={items}
      itemsLoaded={itemsLoaded}
      period={{
        buttonLabel: t("addWeekToShopping", { count: WEEKLY_MENU_SHOPPING_DAYS }),
        sheetTitle: t("shoppingWeekSheetTitle", range),
        note: t("shoppingNoteWeek", range),
      }}
    />
  );
};
