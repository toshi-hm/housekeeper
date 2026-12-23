import { X } from "lucide-react";

interface TagBadgeProps {
  name: string;
  color?: string | null;
  /** 指定すると削除ボタンを表示する */
  onRemove?: () => void;
  removeLabel?: string;
}

const DEFAULT_COLOR = "#6b7280";

/** 色は利用者が選ぶので文字には使わず、点・枠・薄い背景だけで示す（どの色でも文字を読めるようにする）。 */
export const TagBadge = ({ name, color, onRemove, removeLabel }: TagBadgeProps) => (
  <span
    className="inline-flex items-center gap-2 rounded-full border px-2 py-0 text-xs font-medium text-foreground"
    style={{
      borderColor: (color ?? DEFAULT_COLOR) + "66",
      backgroundColor: (color ?? DEFAULT_COLOR) + "1a",
    }}
  >
    <span
      className="h-2 w-2 shrink-0 rounded-full"
      style={{ backgroundColor: color ?? DEFAULT_COLOR }}
    />
    {name}
    {onRemove && (
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel ?? `remove ${name}`}
        className="relative ml-0 rounded-full p-2 after:absolute after:-inset-2 after:content-[''] hover:bg-black/10"
      >
        <X className="h-3 w-3" />
      </button>
    )}
  </span>
);
