import { Link } from "@tanstack/react-router";
import { Calendar, Check, MapPin, Minus, NotebookPen, Tag } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ExpiryBadge } from "@/components/atoms/ExpiryBadge";
import { FrozenBadge } from "@/components/atoms/FrozenBadge";
import { ItemImage } from "@/components/atoms/ItemImage";
import { OpenedAlertBadge } from "@/components/atoms/OpenedAlertBadge";
import { Spinner } from "@/components/atoms/Spinner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { parseLocalDate } from "@/lib/dateUtils";
import type { DashboardSearch } from "@/lib/dashboardSearch";
import { cn } from "@/lib/utils";
import { formatRemaining, getExpiryStatus, type Item } from "@/types/item";

interface ItemCardProps {
  item: Item;
  dashboardSearch?: DashboardSearch;
  categoryName?: string | undefined;
  locationName?: string | undefined;
  warningDays?: number;
  /** 開封後使用推奨日数（アイテム個別設定とカテゴリ既定値を呼び出し元で解決した値、
   *  {@link resolveOpenedAlertThresholdDays}）。未設定なら開封アラートは表示しない（#752）。 */
  openedAlertThresholdDays?: number | null;
  onQuickConsume?: (item: Item) => void;
  isQuickConsuming?: boolean;
  /** 他アイテムのクイック消費が処理中の間、このボタンを無効化する（#571）。 */
  quickConsumeDisabled?: boolean;
  /** クイックメモ（#380）を開くトリガー。詳細ページへ遷移せず notes だけを編集する。 */
  onQuickMemo?: (item: Item) => void;
  /** Pre-resolved signed image URL (e.g. from useSignedItemImages) to avoid a per-card fetch. */
  imageUrl?: string;
  /** 一括操作の選択モード（#359） */
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (item: Item) => void;
}

export const ItemCard = ({
  item,
  dashboardSearch,
  categoryName,
  locationName,
  warningDays,
  openedAlertThresholdDays,
  onQuickConsume,
  isQuickConsuming = false,
  quickConsumeDisabled = false,
  onQuickMemo,
  imageUrl,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
}: ItemCardProps) => {
  const { t, i18n } = useTranslation("items");
  const expiryStatus = getExpiryStatus(item.expiry_date, warningDays);
  const isUrgent = expiryStatus === "expired" || expiryStatus === "expiring-soon";
  const isEmpty = item.units === 0;

  const cardInner = (
    <Card
      className={cn(
        "relative h-full transition-shadow group-hover:shadow-md",
        isUrgent && !isEmpty && "border-yellow-400",
        expiryStatus === "expired" && !isEmpty && "border-red-400",
        isEmpty && "border-dashed",
        selectionMode && isSelected && "border-primary ring-2 ring-primary",
      )}
    >
      {selectionMode && (
        <span
          className={cn(
            "absolute left-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 shadow",
            isSelected
              ? "border-primary bg-primary text-primary-foreground"
              : "border-white bg-white/80",
          )}
        >
          {isSelected && <Check className="h-4 w-4" />}
        </span>
      )}
      <ItemImage
        imagePath={item.image_path}
        alt={item.name}
        className={cn("aspect-square rounded-t-lg", isEmpty && "opacity-50 grayscale")}
        signedUrl={imageUrl}
      />
      <CardContent className="p-4">
        <h3
          className={cn(
            "line-clamp-2 font-semibold leading-tight",
            isEmpty && "text-muted-foreground",
          )}
        >
          {item.name}
        </h3>
        <div className="mt-2 space-y-2 text-xs text-muted-foreground">
          {categoryName && (
            <div className="flex items-center gap-2">
              <Tag className="h-3 w-3" />
              <span>{categoryName}</span>
            </div>
          )}
          {locationName && (
            <div className="flex items-center gap-2">
              <MapPin className="h-3 w-3" />
              <span>{locationName}</span>
            </div>
          )}
          {item.expiry_date && (
            <div className="flex items-center gap-2">
              <Calendar className="h-3 w-3" />
              <span>{parseLocalDate(item.expiry_date).toLocaleDateString(i18n.language)}</span>
            </div>
          )}
        </div>
      </CardContent>
      <CardFooter className="relative z-10 flex items-center justify-between p-4 pt-0">
        <span className="text-sm font-medium">
          {isEmpty ? (
            <span className="text-muted-foreground">{t("emptyStock")}</span>
          ) : (
            <span>
              {t("unitsDisplay", { units: item.units })}
              {item.opened_remaining !== null && item.opened_remaining !== undefined && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {t("remainingDisplay", {
                    amount: formatRemaining(item.units, item.content_amount, item.opened_remaining),
                    unit: item.content_unit,
                  })}
                </span>
              )}
            </span>
          )}
        </span>
        <div className="flex items-center gap-2">
          {!selectionMode && onQuickMemo && (
            <Button
              variant="outline"
              size="icon"
              className="relative h-7 w-7 shrink-0 after:absolute after:-inset-2 after:content-['']"
              aria-label={t("quickMemo")}
              onClick={() => onQuickMemo(item)}
            >
              <NotebookPen className="h-3.5 w-3.5" />
            </Button>
          )}
          {!isEmpty && !selectionMode && onQuickConsume && (
            <Button
              variant="outline"
              size="icon"
              className="relative h-7 w-7 shrink-0 after:absolute after:-inset-2 after:content-['']"
              aria-label={t("quickConsume")}
              disabled={isQuickConsuming || quickConsumeDisabled}
              onClick={() => onQuickConsume(item)}
            >
              {isQuickConsuming ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <Minus className="h-3.5 w-3.5" />
              )}
            </Button>
          )}
          <FrozenBadge count={item.frozen_lot_count} />
          <ExpiryBadge
            expiryDate={item.expiry_date}
            warningDays={warningDays}
            expiryType={item.expiry_type}
          />
          <OpenedAlertBadge openedAt={item.opened_at} thresholdDays={openedAlertThresholdDays} />
        </div>
      </CardFooter>
    </Card>
  );

  if (selectionMode) {
    return (
      <SelectionWrapper
        onClick={() => onToggleSelect?.(item)}
        label={item.name}
        selected={isSelected}
      >
        {cardInner}
      </SelectionWrapper>
    );
  }

  return (
    <div className="group relative h-full">
      {cardInner}
      <Link
        to="/items/$itemId"
        params={{ itemId: item.id }}
        search={{ dashboard: dashboardSearch }}
        aria-label={item.name}
        className="absolute inset-0 z-0"
      />
    </div>
  );
};

interface SelectionWrapperProps {
  onClick: () => void;
  label: string;
  selected: boolean;
  children: ReactNode;
}

const SelectionWrapper = ({ onClick, label, selected, children }: SelectionWrapperProps) => (
  <div
    role="checkbox"
    aria-checked={selected}
    aria-label={label}
    tabIndex={0}
    onClick={onClick}
    onKeyDown={(e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onClick();
      }
    }}
    className="block cursor-pointer"
  >
    {children}
  </div>
);
