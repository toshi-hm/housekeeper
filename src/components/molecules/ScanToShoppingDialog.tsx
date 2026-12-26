import { PackageCheck, PackageSearch, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { ProductLookupResult } from "@/components/molecules/ProductLookupResult";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { BarcodeLookupErrorType } from "@/hooks/useBarcodeLookup";
import { useDialogA11y } from "@/hooks/useDialogA11y";
import { isImeKeyEvent } from "@/lib/ime";

interface ScanToShoppingDialogProps {
  open: boolean;
  /** バーコード照合中（在庫検索 / API 問い合わせ）かどうか */
  isLooking: boolean;
  /** 解決された商品名（在庫一致名 or API 取得名、未取得なら空文字） */
  defaultName: string;
  /** 既存の在庫アイテムに一致したか */
  matchedExisting: boolean;
  /** 商品検索APIの呼び出しが失敗した場合のエラー種別（#851） */
  errorType?: BarcodeLookupErrorType | null;
  isSubmitting?: boolean;
  onConfirm: (name: string) => void;
  onClose: () => void;
}

export const ScanToShoppingDialog = ({
  open,
  isLooking,
  defaultName,
  matchedExisting,
  errorType,
  isSubmitting,
  onConfirm,
  onClose,
}: ScanToShoppingDialogProps) => {
  const { t } = useTranslation("shopping");
  const { t: tCommon } = useTranslation("common");
  const [name, setName] = useState(defaultName);
  const [prevDefaultName, setPrevDefaultName] = useState(defaultName);
  const titleId = useId();
  const containerRef = useDialogA11y<HTMLDivElement>({
    open,
    onClose,
    disableClose: isSubmitting,
  });

  // 照合完了後に解決済みの商品名を入力欄へ反映する（prop 変化時の state 調整）
  if (defaultName !== prevDefaultName) {
    setPrevDefaultName(defaultName);
    setName(defaultName);
  }

  // 続けて未登録の商品を読み取ると defaultName はどちらも空で変わらないため、
  // 開き直したときにも、前の商品で入力した名前を消す
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setName(defaultName);
  }

  if (!open) return null;

  const handleConfirm = () => {
    if (isSubmitting) return;
    const trimmed = name.trim();
    if (trimmed) onConfirm(trimmed);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:justify-center">
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full rounded-t-2xl bg-background p-4 shadow-xl sm:max-w-md sm:rounded-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id={titleId} className="text-lg font-bold">
            {t("scanDialogTitle")}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label={tCommon("close")}
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        {isLooking ? (
          <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
            <Spinner />
            <span className="text-sm">{t("scanLookingUp")}</span>
          </div>
        ) : (
          <div className="space-y-4">
            {errorType ? (
              <ProductLookupResult isLoading={false} product={null} errorType={errorType} />
            ) : (
              <div className="flex items-center gap-2 rounded-md bg-muted/60 p-4 text-sm">
                {matchedExisting ? (
                  <>
                    <PackageCheck className="h-5 w-5 shrink-0 text-primary" />
                    <span>{t("scanMatchedExisting")}</span>
                  </>
                ) : (
                  <>
                    <PackageSearch className="h-5 w-5 shrink-0 text-muted-foreground" />
                    <span>{t("scanNewProduct")}</span>
                  </>
                )}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="scan-name">{t("itemName")}</Label>
              <Input
                id="scan-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("itemNamePlaceholder")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isImeKeyEvent(e)) handleConfirm();
                }}
                autoFocus
              />
            </div>
            <div className="flex gap-2">
              <Button
                className="flex-1"
                onClick={handleConfirm}
                disabled={!name.trim() || isSubmitting}
              >
                {t("scanAddConfirm")}
              </Button>
              <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
                {t("common:cancel")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
