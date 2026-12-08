import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { formatMenuDate } from "@/lib/menuFormat";

interface MenuDateNavigatorProps {
  /** 表示中の日付（YYYY-MM-DD） */
  date: string;
  /** 今日（YYYY-MM-DD、JST）。`date` と異なるときだけ「今日」ボタンを出す */
  today: string;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
}

/** 献立画面の日付切替（`<` 日付 `>` + 「今日」）。props のみで動く表示 molecule。 */
export const MenuDateNavigator = ({
  date,
  today,
  onPrev,
  onNext,
  onToday,
}: MenuDateNavigatorProps) => {
  const { t, i18n } = useTranslation("menu");
  const label = formatMenuDate(date, i18n.language);
  const isToday = date === today;

  return (
    <div className="flex items-center justify-between gap-2">
      <Button
        variant="ghost"
        size="icon"
        className="h-11 w-11"
        onClick={onPrev}
        aria-label={t("prevDay")}
      >
        <ChevronLeft className="h-5 w-5" />
      </Button>
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
        <time dateTime={date} className="text-base font-semibold" aria-live="polite">
          {label}
        </time>
        {isToday ? (
          <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
            {t("today")}
          </span>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={onToday}
            aria-label={t("goToToday")}
          >
            {t("today")}
          </Button>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="h-11 w-11"
        onClick={onNext}
        aria-label={t("nextDay")}
      >
        <ChevronRight className="h-5 w-5" />
      </Button>
    </div>
  );
};
