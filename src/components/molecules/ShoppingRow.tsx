import { CheckCircle2, Pencil, ShoppingCart, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { SwipeableRow } from "@/components/molecules/SwipeableRow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isImeKeyEvent } from "@/lib/ime";
import { cn } from "@/lib/utils";

export interface CheapestStoreHint {
  storeName: string;
  unitPrice: number;
}

interface ShoppingRowProps {
  id: string;
  name: string;
  desiredUnits: number;
  note?: string | null;
  isPurchased?: boolean;
  /** auto_reorder が有効なアイテムの消費によって自動追加された行かどうか (#353) */
  isAutoAdded?: boolean;
  /** 過去に複数店舗で購入履歴がある場合の最安店舗・単価（#697の集計を再利用、#854）。
   *  比較対象データが無い場合は表示しない。 */
  cheapestStore?: CheapestStoreHint | null;
  isEditing?: boolean;
  isSaving?: boolean;
  /** 片手・濡れた手での操作を想定するタップターゲット44px規約に揃える（買い物中モード、#980）。 */
  touchTarget?: boolean;
  /** タッチで行を横スワイプして操作できるようにする。右: 在庫に追加（onPurchase）、
   *  左: 削除（onDelete）。ボタンでも同じ操作ができるため補助的な近道。 */
  swipeEnabled?: boolean;
  /** 「カートに入れた」の軽量チェックオフ状態（#983）。買い物中モード専用で、
   *  onToggleCartCheck が指定されたときだけチェックボックスを表示する。 */
  isCartChecked?: boolean;
  onPurchase?: (id: string) => void;
  onDelete?: (id: string) => void;
  onEdit?: (id: string) => void;
  onToggleCartCheck?: (id: string) => void;
  onEditSave?: (
    id: string,
    data: { name: string; desiredUnits: number; note: string | null },
  ) => void;
  onEditCancel?: () => void;
}

export const ShoppingRow = ({
  id,
  name,
  desiredUnits,
  note,
  isPurchased,
  isAutoAdded,
  cheapestStore,
  isEditing,
  isSaving,
  touchTarget,
  swipeEnabled = false,
  isCartChecked,
  onPurchase,
  onDelete,
  onEdit,
  onEditSave,
  onEditCancel,
  onToggleCartCheck,
}: ShoppingRowProps) => {
  const { t } = useTranslation("shopping");

  const [editName, setEditName] = useState(name);
  const [editUnits, setEditUnits] = useState(String(desiredUnits));
  const [editNote, setEditNote] = useState(note ?? "");
  const [nameError, setNameError] = useState(false);
  const [unitsError, setUnitsError] = useState<string | null>(null);

  const resetEditState = () => {
    setEditName(name);
    setEditUnits(String(desiredUnits));
    setEditNote(note ?? "");
    setNameError(false);
    setUnitsError(null);
  };

  const handleEditStart = () => {
    resetEditState();
    onEdit?.(id);
  };

  const handleSave = () => {
    if (!editName.trim()) {
      setNameError(true);
      return;
    }
    const parsedUnits = parseInt(editUnits, 10);
    if (isNaN(parsedUnits) || parsedUnits <= 0) {
      setUnitsError(t("invalidUnits"));
      return;
    }
    setUnitsError(null);
    onEditSave?.(id, {
      name: editName.trim(),
      desiredUnits: parsedUnits,
      note: editNote.trim() || null,
    });
  };

  const handleCancel = () => {
    resetEditState();
    onEditCancel?.();
  };

  if (isEditing) {
    return (
      <div className="space-y-2 rounded-lg border p-4">
        <Input
          value={editName}
          onChange={(e) => {
            setEditName(e.target.value);
            if (nameError) setNameError(false);
          }}
          placeholder={t("itemNamePlaceholder")}
          autoFocus
          disabled={isSaving}
          aria-invalid={nameError}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isImeKeyEvent(e)) handleSave();
            if (e.key === "Escape" && !isImeKeyEvent(e)) handleCancel();
          }}
        />
        {nameError && <p className="mt-0.5 text-xs text-destructive">{t("nameRequired")}</p>}
        <div className="flex gap-2">
          <div className="flex-1">
            <Input
              type="number"
              min={1}
              value={editUnits}
              onChange={(e) => {
                setEditUnits(e.target.value);
                setUnitsError(null);
              }}
              placeholder={t("desiredUnitsLabel")}
              disabled={isSaving}
              aria-invalid={!!unitsError}
            />
            {unitsError && <p className="mt-0.5 text-xs text-destructive">{unitsError}</p>}
          </div>
          <div className="flex-[2]">
            <Input
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              placeholder={t("notePlaceholder")}
              disabled={isSaving}
            />
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            className="flex-1"
            onClick={handleSave}
            disabled={!editName.trim() || isSaving}
          >
            {isSaving ? <Spinner className="h-4 w-4" /> : t("editSave")}
          </Button>
          <Button size="sm" variant="outline" onClick={handleCancel} disabled={isSaving}>
            {t("editCancel")}
          </Button>
        </div>
      </div>
    );
  }

  const row = (
    <div
      className={cn(
        "flex items-center gap-4 rounded-lg border p-4",
        isPurchased && "border-dashed",
      )}
    >
      {onToggleCartCheck && (
        // #980の44pxタップターゲット規約: チェックボックス自体を44x44まで
        // 拡大すると視覚上不自然なため、ExpiryCheckItemと同じくlabelで包んで
        // パディングにより有効タップ領域を広げる（クリック可能領域はlabel全体）。
        <label
          className={cn(
            "flex shrink-0 cursor-pointer items-center justify-center",
            touchTarget ? "h-11 w-11" : "h-5 w-5",
          )}
        >
          <input
            type="checkbox"
            checked={!!isCartChecked}
            onChange={() => onToggleCartCheck(id)}
            className="h-5 w-5 shrink-0 accent-primary"
            aria-label={t("cartCheckOffLabel")}
          />
        </label>
      )}
      {isPurchased ? (
        <CheckCircle2 className="h-5 w-5 shrink-0 text-green-700 dark:text-green-400" />
      ) : (
        <ShoppingCart className="h-5 w-5 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "flex items-center gap-2 font-medium",
            (isPurchased || isCartChecked) && "line-through",
            isPurchased && "text-muted-foreground",
          )}
        >
          {name}
          {isAutoAdded && (
            <span className="rounded-full bg-muted px-2 py-0 text-xs font-normal text-muted-foreground">
              {t("autoAddedBadge")}
            </span>
          )}
        </p>
        <p className="text-sm text-muted-foreground">
          {t("desiredUnits")}: {desiredUnits}
          {note && ` · ${note}`}
        </p>
        {cheapestStore && (
          <p className="text-xs text-muted-foreground">
            {t("cheapestStoreHint", {
              storeName: cheapestStore.storeName,
              price: cheapestStore.unitPrice.toLocaleString(),
            })}
          </p>
        )}
      </div>
      <div className="flex shrink-0 gap-2">
        {!isPurchased && onPurchase && (
          <Button variant="outline" size={touchTarget ? "lg" : "sm"} onClick={() => onPurchase(id)}>
            {t("markPurchased")}
          </Button>
        )}
        {!isPurchased && onEdit && (
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              "text-muted-foreground hover:text-foreground",
              touchTarget && "h-11 w-11",
            )}
            onClick={handleEditStart}
            aria-label={t("editItem")}
          >
            <Pencil className="h-4 w-4" />
          </Button>
        )}
        {onDelete && (
          <Button
            variant="ghost"
            size="icon"
            className={cn(
              "text-muted-foreground hover:text-destructive",
              touchTarget && "h-11 w-11",
            )}
            onClick={() => onDelete(id)}
            aria-label={t("common:delete")}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  );

  if (!swipeEnabled) return row;

  return (
    <SwipeableRow
      rightAction={
        !isPurchased && onPurchase
          ? {
              label: t("markPurchased"),
              icon: <ShoppingCart className="h-4 w-4" aria-hidden="true" />,
              className: "bg-green-600",
              onTrigger: () => onPurchase(id),
            }
          : undefined
      }
      leftAction={
        onDelete
          ? {
              label: t("common:delete"),
              icon: <Trash2 className="h-4 w-4" aria-hidden="true" />,
              className: "bg-destructive",
              onTrigger: () => onDelete(id),
            }
          : undefined
      }
    >
      {row}
    </SwipeableRow>
  );
};
