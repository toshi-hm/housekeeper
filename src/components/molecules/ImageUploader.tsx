import { Camera, Trash2, Upload } from "lucide-react";
import { type DragEvent, type KeyboardEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

// #702: This only guards against pathologically large picks (e.g. a
// multi-shot burst mistakenly selected) so the browser doesn't hang trying
// to decode them. It intentionally does NOT enforce the final 5MB upload
// limit — modern phone cameras routinely produce 6-15MB photos, and
// rejecting those here would block the file before compressImageForUpload
// (called later, in uploadItemImage) ever gets a chance to shrink it well
// under 5MB. The real size limit is enforced post-compression instead.
const MAX_RAW_SIZE_BYTES = 30 * 1024 * 1024;
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

interface ImageUploaderProps {
  previewUrl?: string | null;
  isUploading?: boolean;
  onFile: (file: File) => void;
  onDelete?: () => void;
  /** 削除ボタンの aria-label（既定: 「削除」）。同じ画面に別の削除ボタンがあるときに区別する */
  deleteLabel?: string;
}

export const ImageUploader = ({
  previewUrl,
  isUploading,
  onFile,
  onDelete,
  deleteLabel,
}: ImageUploaderProps) => {
  const { t } = useTranslation("items");
  const { t: tCommon } = useTranslation("common");
  const inputRef = useRef<HTMLInputElement>(null);
  const captureInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState("");
  const errorId = useId();

  const validate = (file: File): string => {
    if (!ALLOWED_TYPES.includes(file.type)) return t("imageErrorType");
    if (file.size > MAX_RAW_SIZE_BYTES) return t("imageErrorSize");
    return "";
  };

  const handleFile = (file: File) => {
    const err = validate(file);
    if (err) {
      setError(err);
      return;
    }
    setError("");
    onFile(file);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = "";
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => setIsDragging(false);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  };

  const handleZoneKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    inputRef.current?.click();
  };

  return (
    <div className="space-y-2">
      {previewUrl ? (
        <div
          className={`relative rounded-lg ${isDragging ? "ring-2 ring-primary ring-offset-2" : ""}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <img src={previewUrl} alt="" className="h-40 w-full rounded-lg object-cover" />
          <div className="absolute right-2 top-2 flex gap-2">
            <Button
              type="button"
              size="icon"
              variant="secondary"
              onClick={() => inputRef.current?.click()}
              disabled={isUploading}
              aria-label={t("imageReplace")}
              aria-describedby={error ? errorId : undefined}
            >
              <Upload className="h-4 w-4" />
            </Button>
            {onDelete && (
              <Button
                type="button"
                size="icon"
                variant="destructive"
                onClick={onDelete}
                disabled={isUploading}
                aria-label={deleteLabel ?? tCommon("delete")}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
          {isUploading && (
            <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/40 text-sm text-white">
              {t("imageUploading")}
            </div>
          )}
        </div>
      ) : isUploading ? (
        // 画像がまだ無い状態でのアップロード中。重ねて選べないよう操作を出さない
        <div
          role="status"
          className="flex h-40 items-center justify-center rounded-lg border-2 border-dashed border-muted-foreground/30 text-sm text-muted-foreground"
        >
          {t("imageUploading")}
        </div>
      ) : (
        <div
          className={`flex h-40 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed transition-colors ${
            isDragging ? "border-primary bg-primary/5" : "border-muted-foreground/30"
          }`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {/* Only the icon+text are wrapped in role="button" — the camera
              button below is a sibling, not a descendant, so the two
              independently-focusable controls don't trigger axe's
              nested-interactive-controls violation. */}
          <div
            role="button"
            tabIndex={0}
            aria-label={t("imageDrop")}
            aria-describedby={error ? errorId : undefined}
            className="flex cursor-pointer flex-col items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => inputRef.current?.click()}
            onKeyDown={handleZoneKeyDown}
          >
            <Upload className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t("imageDrop")}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => captureInputRef.current?.click()}
            aria-describedby={error ? errorId : undefined}
          >
            <Camera className="mr-2 h-4 w-4" />
            {t("imageCapture")}
          </Button>
        </div>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        aria-label={t("imageDrop")}
        onChange={handleInputChange}
      />
      {/* capture 付きの入力はスマホでカメラを直接開くため、写真の選択とは分ける（#1476） */}
      <input
        ref={captureInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="hidden"
        aria-label={t("imageCapture")}
        onChange={handleInputChange}
      />
      {error && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
};
