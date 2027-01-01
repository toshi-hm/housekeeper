import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/molecules/ConfirmDialog";
import { ImageUploader } from "@/components/molecules/ImageUploader";
import { Button } from "@/components/ui/button";
import { useSignedItemImage } from "@/hooks/useItemImage";
import { useWarrantyPhoto, type WarrantyPhotoKind } from "@/hooks/useWarrantyPhoto";
import type { Item } from "@/types/item";

export const ItemWarranty = ({ item }: { item: Item }) => {
  const { t } = useTranslation("items");
  const receipt = useSignedItemImage(item.receipt_path);
  const warranty = useSignedItemImage(item.warranty_path);
  const save = useWarrantyPhoto(item.id);
  const [error, setError] = useState(false);
  const [deletingKind, setDeletingKind] = useState<WarrantyPhotoKind | null>(null);
  const photoLabel = { receipt: t("receiptPhoto"), warranty: t("warrantyPhoto") } as const;
  const change = async (kind: WarrantyPhotoKind, file: File | null) => {
    if (save.isPending) return;
    setError(false);
    try {
      await save.mutateAsync({
        kind,
        file,
        oldPath: kind === "receipt" ? item.receipt_path : item.warranty_path,
      });
    } catch {
      setError(true);
    }
  };
  return (
    <section className="space-y-4 rounded-lg border p-4" aria-label={t("warrantyUntil")}>
      <ConfirmDialog
        open={deletingKind !== null}
        title={deletingKind ? t("deleteWarrantyPhoto", { name: photoLabel[deletingKind] }) : ""}
        message={t("deletePhotoConfirm")}
        confirmLabel={t("common:delete")}
        onConfirm={() => {
          if (!deletingKind) return;
          setDeletingKind(null);
          void change(deletingKind, null);
        }}
        onCancel={() => setDeletingKind(null)}
      />
      <h2 className="font-medium">{t("warrantyUntil")}</h2>
      <p>{item.warranty_until ?? t("warrantyUnset")}</p>
      {(["receipt", "warranty"] as const).map((kind) => {
        const query = kind === "receipt" ? receipt : warranty;
        const path = kind === "receipt" ? item.receipt_path : item.warranty_path;
        const label = photoLabel[kind];
        return (
          <fieldset key={kind} disabled={save.isPending} className="space-y-2">
            <legend className="text-sm font-medium">{label}</legend>
            {query.data && (
              <a
                href={query.data}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm underline"
              >
                {t("openWarrantyPhoto", { name: label })}
              </a>
            )}
            <ImageUploader
              previewUrl={query.data}
              isUploading={save.isPending}
              onFile={(file) => void change(kind, file)}
              onDelete={path ? () => setDeletingKind(kind) : undefined}
              deleteLabel={t("deleteWarrantyPhoto", { name: label })}
            />
            {path && !query.data && (
              <Button variant="outline" size="sm" onClick={() => setDeletingKind(kind)}>
                {t("deleteWarrantyPhoto", { name: label })}
              </Button>
            )}
            {query.isError && (
              <div role="alert">
                <p>{t("warrantyPhotoError")}</p>
                <Button onClick={() => void query.refetch()}>{t("common:retry")}</Button>
              </div>
            )}
          </fieldset>
        );
      })}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t("warrantyPhotoError")}
        </p>
      )}
    </section>
  );
};
