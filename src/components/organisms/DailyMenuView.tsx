import { useQueryClient } from "@tanstack/react-query";
import { type TouchEvent, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/components/atoms/Skeleton";
import { MenuDateNavigator } from "@/components/molecules/MenuDateNavigator";
import { MenuMealSection } from "@/components/molecules/MenuMealSection";
import { Button } from "@/components/ui/button";
import { useItems } from "@/hooks/useItems";
import { prefetchMenuDay, useMenuDay } from "@/hooks/useMenus";
import { detectAxis, SWIPE_THRESHOLD } from "@/lib/gesture";
import { addDaysToKey } from "@/lib/menuFormat";
import { MEAL_SLOTS } from "@/types/menu";

import { DailyMenuShopping } from "./DailyMenuShopping";
import { MenuRecipeCard } from "./MenuRecipeCard";
import { WeeklyMenuShopping } from "./WeeklyMenuShopping";

interface DailyMenuViewProps {
  /** 表示する日付（YYYY-MM-DD） */
  date: string;
  /** 今日（YYYY-MM-DD、JST） */
  today: string;
  onDateChange: (date: string) => void;
}

/**
 * 横スワイプの判定。横移動が縦移動より大きく、かつしきい値以上のときだけ
 * 日付を切り替える（縦スクロールを邪魔しない。agent-menu.md §1.2）。
 * 左へ払う = 次の日、右へ払う = 前の日。
 */
const resolveDaySwipe = (dx: number, dy: number): -1 | 1 | null => {
  if (detectAxis(dx, dy) !== "x") return null;
  if (dx <= -SWIPE_THRESHOLD) return 1;
  if (dx >= SWIPE_THRESHOLD) return -1;
  return null;
};

/** ダイアログ・シートの中や入力欄（テキスト選択のドラッグ）では日付を切り替えない */
const SWIPE_EXCLUDED_SELECTOR =
  '[role="dialog"],[role="alertdialog"],input,textarea,select,[contenteditable]:not([contenteditable="false"])';

/**
 * スワイプで日付を切り替えないタッチか。
 * モーダル（シート・確認ダイアログ）はポータルを使わずカードの中で描画されるため、
 * 背景のオーバーレイで払ったタッチもここに届く。モーダルが開いている間は日付を切り替えない（#1367）。
 */
const isSwipeExcluded = (target: EventTarget | null, root: Element): boolean =>
  (target instanceof Element && target.closest(SWIPE_EXCLUDED_SELECTOR) !== null) ||
  root.querySelector('[aria-modal="true"]') !== null;

/** 献立の日表示。日付ナビ + スワイプ + 朝・昼・夜の 3 枠。前後の日は先読みする。 */
export const DailyMenuView = ({ date, today, onDateChange }: DailyMenuViewProps) => {
  const { t } = useTranslation("menu");
  const { t: tCommon } = useTranslation("common");
  const qc = useQueryClient();
  const { data: menuDay, isLoading, isLoadingError: isError, refetch } = useMenuDay(date);
  const { data: items = [], isSuccess: itemsLoaded } = useItems();
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const prevDate = addDaysToKey(date, -1);
  const nextDate = addDaysToKey(date, 1);

  useEffect(() => {
    void prefetchMenuDay(qc, prevDate);
    void prefetchMenuDay(qc, nextDate);
  }, [qc, prevDate, nextDate]);

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (e.touches.length !== 1 || !touch || isSwipeExcluded(e.target, e.currentTarget)) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = e.changedTouches[0];
    if (!start || !touch) return;
    const direction = resolveDaySwipe(touch.clientX - start.x, touch.clientY - start.y);
    if (direction === null) return;
    onDateChange(direction === 1 ? nextDate : prevDate);
  };

  const isDayEmpty = menuDay ? MEAL_SLOTS.every((slot) => menuDay[slot].length === 0) : false;

  return (
    <div
      className="space-y-4"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        touchStartRef.current = null;
      }}
    >
      <MenuDateNavigator
        date={date}
        today={today}
        onPrev={() => onDateChange(prevDate)}
        onNext={() => onDateChange(nextDate)}
        onToday={() => onDateChange(today)}
      />

      {isLoading ? (
        <div role="status" aria-busy="true" aria-label={t("loading")} className="space-y-6">
          {MEAL_SLOTS.map((slot) => (
            <div key={slot} className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-12 w-full rounded-lg" />
            </div>
          ))}
        </div>
      ) : isError || !menuDay ? (
        <div
          role="alert"
          className="space-y-4 rounded-lg border border-destructive p-4 text-destructive"
        >
          <p className="font-medium">{t("loadError")}</p>
          <Button variant="outline" className="min-h-11" onClick={() => void refetch()}>
            {tCommon("retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          {isDayEmpty ? (
            <p className="rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">
              {t("emptyDay")}
            </p>
          ) : (
            <DailyMenuShopping
              date={date}
              recipes={MEAL_SLOTS.flatMap((slot) => menuDay[slot])}
              items={items}
              itemsLoaded={itemsLoaded}
            />
          )}
          <WeeklyMenuShopping startDate={today} items={items} itemsLoaded={itemsLoaded} />
          {MEAL_SLOTS.map((slot) => (
            <MenuMealSection key={slot} slot={slot} isEmpty={menuDay[slot].length === 0}>
              {menuDay[slot].map((recipe) => (
                <MenuRecipeCard
                  key={recipe.id}
                  recipe={recipe}
                  items={items}
                  itemsLoaded={itemsLoaded}
                />
              ))}
            </MenuMealSection>
          ))}
        </div>
      )}
    </div>
  );
};
