import { X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/atoms/Spinner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useDialogA11y } from "@/hooks/useDialogA11y";
import { useImportMenuPlan } from "@/hooks/useMenus";
import { formatMenuDate } from "@/lib/menuFormat";
import { useToast } from "@/lib/toast-context";
import {
  MEAL_SLOTS,
  type MealSlot,
  type MenuImportIssue,
  type MenuImportPayload,
  parseMenuImportJson,
} from "@/types/menu";

interface MenuImportDialogProps {
  open: boolean;
  onClose: () => void;
  /** 登録成功時。取り込んだ最初の日付（YYYY-MM-DD）を渡す */
  onImported?: (firstDate: string) => void;
}

const SLOT_LABEL_KEY = {
  breakfast: "slotBreakfast",
  lunch: "slotLunch",
  dinner: "slotDinner",
} as const satisfies Record<MealSlot, string>;

type DialogBodyProps = Omit<MenuImportDialogProps, "open">;

const DialogBody = ({ onClose, onImported }: DialogBodyProps) => {
  const { t, i18n } = useTranslation("menu");
  const { t: tCommon } = useTranslation("common");
  const { toast } = useToast();
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const importPlan = useImportMenuPlan();
  const [text, setText] = useState("");
  const [issues, setIssues] = useState<MenuImportIssue[]>([]);
  const [payload, setPayload] = useState<MenuImportPayload | null>(null);
  const isSubmitting = importPlan.isPending;

  const containerRef = useDialogA11y<HTMLDivElement>({
    open: true,
    onClose,
    disableClose: isSubmitting,
  });

  const handleValidate = () => {
    const result = parseMenuImportJson(text);
    if (result.success) {
      setIssues([]);
      setPayload(result.data);
    } else {
      setIssues(result.issues);
      setPayload(null);
    }
  };

  const handleSubmit = async () => {
    if (!payload) return;
    try {
      const result = await importPlan.mutateAsync(payload);
      toast(t("importSuccess", { days: result.days, recipes: result.recipes }), "success");
      const firstDate = [...payload.days.map((day) => day.date)].sort()[0];
      onClose();
      if (firstDate) onImported?.(firstDate);
    } catch {
      // エラー toast は useImportMenuPlan.onError が出す
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:justify-center"
      onClick={() => !isSubmitting && onClose()}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex max-h-[90vh] w-full flex-col rounded-t-2xl bg-background p-4 shadow-xl sm:max-w-lg sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-start justify-between gap-2">
          <h2 id={titleId} className="text-lg font-bold">
            {t("importTitle")}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 shrink-0"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label={tCommon("close")}
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          {payload ? (
            <section aria-labelledby={`${baseId}-preview`} className="space-y-2">
              <h3 id={`${baseId}-preview`} className="text-sm font-semibold">
                {t("importPreview")}
              </h3>
              <ul className="space-y-2 text-sm">
                {payload.days.map((day) => (
                  <li key={day.date} className="rounded-md border p-2">
                    <p className="font-medium">{formatMenuDate(day.date, i18n.language)}</p>
                    <ul className="mt-1 space-y-0.5">
                      {MEAL_SLOTS.filter((slot) => day.meals[slot] !== undefined).map((slot) => {
                        const recipes = day.meals[slot] ?? [];
                        return (
                          <li key={slot}>
                            <span className="text-muted-foreground">
                              {t(SLOT_LABEL_KEY[slot])}:
                            </span>{" "}
                            {recipes.length === 0
                              ? t("importPreviewEmptySlot")
                              : recipes.map((recipe) => recipe.name).join("、")}
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">{t("importDescription")}</p>
              <div className="space-y-1">
                <Label htmlFor={`${baseId}-json`}>{t("importJsonLabel")}</Label>
                <Textarea
                  id={`${baseId}-json`}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={10}
                  spellCheck={false}
                  className="font-mono text-xs sm:text-xs"
                  aria-invalid={issues.length > 0}
                  aria-describedby={issues.length > 0 ? `${baseId}-issues` : undefined}
                />
              </div>
              {issues.length > 0 ? (
                <div
                  id={`${baseId}-issues`}
                  role="alert"
                  className="space-y-1 rounded-md border border-destructive p-2 text-sm text-destructive"
                >
                  <p className="font-medium">{t("importValidationError")}</p>
                  <ul className="list-disc space-y-0.5 pl-5 text-xs">
                    {issues.map((issue, index) => (
                      <li key={`${issue.path}-${index}`}>
                        <code>{issue.path || t("importRoot")}</code>: {issue.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          {payload ? (
            <>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setPayload(null)}
                disabled={isSubmitting}
              >
                {t("importBack")}
              </Button>
              <Button
                className="min-h-11"
                onClick={() => void handleSubmit()}
                disabled={isSubmitting}
              >
                {isSubmitting ? <Spinner className="mr-2 h-4 w-4" /> : null}
                {t("importSubmit")}
              </Button>
            </>
          ) : (
            <Button className="min-h-11" onClick={handleValidate} disabled={text.trim() === ""}>
              {t("importValidate")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * 献立 JSON の取り込み（貼り付け → 検証 → プレビュー → 登録）。agent-menu.md §2.4。
 * 開くたびに入力を初期化するため、開いている間だけ中身をマウントする。
 */
export const MenuImportDialog = ({ open, ...rest }: MenuImportDialogProps) =>
  open ? <DialogBody {...rest} /> : null;
