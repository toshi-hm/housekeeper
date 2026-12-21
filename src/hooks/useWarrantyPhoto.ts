import { useMutation, useQueryClient } from "@tanstack/react-query";

import { getCurrentHouseholdId } from "@/lib/currentHousehold";
import { compressImageForUpload } from "@/lib/imageCompress";
import { requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";

export type WarrantyPhotoKind = "receipt" | "warranty";

export const saveWarrantyPhoto = async (params: {
  itemId: string;
  kind: WarrantyPhotoKind;
  oldPath?: string | null;
  file: File | null;
}): Promise<void> => {
  requireOnline();
  const { itemId, kind, oldPath, file } = params;
  const bucket = supabase.storage.from("item-images");
  let path: string | null = null;
  if (file) {
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 30 * 1024 * 1024
    )
      throw new Error("Invalid image");
    const upload = await compressImageForUpload(file);
    if (upload.size > 5 * 1024 * 1024) throw new Error("Image too large");
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw new Error("Not authenticated");
    const householdId = await getCurrentHouseholdId(data.user.id);
    const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[upload.type];
    if (!ext) throw new Error("Invalid image");
    path = `${householdId}/${itemId}/${kind}/${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await bucket.upload(path, upload, { contentType: upload.type });
    if (uploadError) throw uploadError;
  }
  const column = kind === "receipt" ? "receipt_path" : "warranty_path";
  const payload = kind === "receipt" ? { receipt_path: path } : { warranty_path: path };
  let update = supabase.from("items").update(payload).eq("id", itemId);
  update = oldPath ? update.eq(column, oldPath) : update.is(column, null);
  const { data, error } = await update.select("id").single();
  if (error || !data) {
    if (path) {
      try {
        await bucket.remove([path]);
      } catch {
        // Rollback cleanup must preserve the original persistence error.
      }
    }
    throw error ?? new Error("Item not found");
  }
  if (oldPath) {
    try {
      await bucket.remove([oldPath]);
    } catch {
      // The new reference is durable; retiring the old object is best effort.
    }
  }
};

export const useWarrantyPhoto = (itemId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: Omit<Parameters<typeof saveWarrantyPhoto>[0], "itemId">) =>
      saveWarrantyPhoto({ ...params, itemId }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["items"] }),
  });
};
