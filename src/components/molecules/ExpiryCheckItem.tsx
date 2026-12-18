import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ColorDot } from "@/components/atoms/ColorDot";
import { cn } from "@/lib/utils";
import type { Item } from "@/types/item";

interface ExpiryCheckItemProps {
  item: Item;
  categoryColor?: string | null;
  /**
   * 使い切りの処理。何もしなかった（対象のロットが無い等）ときは false を返すと
   * チェック表示を戻す（#1388）。失敗時の通知は呼び出し側で行い、例外を投げる。
   */
  onCheck: (item: Item) => Promise<boolean | void>;
}

export const ExpiryCheckItem = ({ item, categoryColor, onCheck }: ExpiryCheckItemProps) => {
  const [checked, setChecked] = useState(false);
  const { i18n } = useTranslation("calendar");
  const isProcessingRef = useRef(false);

  const handleChange = async () => {
    if (checked || isProcessingRef.current) return;
    isProcessingRef.current = true;
    setChecked(true);
    try {
      const consumed = await onCheck(item);
      if (consumed === false) setChecked(false);
    } catch {
      // #1388: エラーの通知は onCheck（useCalendarConsume）が内容に応じて出すため、
      // ここではチェック表示を戻すだけにする（トーストの二重表示を防ぐ）。
      setChecked(false);
    } finally {
      isProcessingRef.current = false;
    }
  };

  const expiryLabel = (() => {
    if (!item.expiry_date) return "";
    const parts = item.expiry_date.slice(0, 10).split("-").map(Number);
    return new Date(parts[0] ?? 0, (parts[1] ?? 1) - 1, parts[2] ?? 1).toLocaleDateString(
      i18n.language,
      {
        month: "short",
        day: "numeric",
      },
    );
  })();

  return (
    <label className="flex cursor-pointer items-start gap-2 py-2">
      <input
        type="checkbox"
        checked={checked}
        onChange={() => {
          void handleChange();
        }}
        className="h-4 w-4 shrink-0 accent-primary"
        aria-label={item.name}
      />
      <ColorDot color={categoryColor} />
      <span
        className={cn(
          "flex-1 text-sm leading-snug",
          checked && "text-muted-foreground line-through",
        )}
      >
        {item.name}
      </span>
      {expiryLabel && (
        <span className={cn("shrink-0 text-xs text-muted-foreground", checked && "line-through")}>
          {expiryLabel}
        </span>
      )}
    </label>
  );
};
