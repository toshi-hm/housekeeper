import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { getCurrentHouseholdId } from "@/lib/currentHousehold";
import { compressImageForUpload } from "@/lib/imageCompress";
import { OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast-context";

/**
 * 献立レシピ 1 品ごとの画像（docs/specs/features/agent-menu.md §4.6）。
 * Storage バケット `menu-images` に `<household_id>/<recipe_id>.<ext>` で置き、
 * `menu_recipes.image_path` にキーを持つ。表示は signed URL。
 */

export const MENU_IMAGE_BUCKET = "menu-images";
const SIGNED_URL_TTL = 60 * 50; // 50 minutes
/** 圧縮後のアップロード上限（バケットの file_size_limit と同じ） */
const MAX_UPLOAD_SIZE_BYTES = 5 * 1024 * 1024;

const MENUS_KEY = ["menus"] as const;
export const menuImageQueryKey = (path: string | null | undefined) => ["menu-image", path] as const;

// image_path の check 制約（jpg|jpeg|png|webp）に合わせ、拡張子は MIME から決める
const EXTENSION_BY_TYPE: Record<string, string | undefined> = {
  "image/webp": "webp",
  "image/png": "png",
  "image/jpeg": "jpg",
};

export const menuImageExtension = (mimeType: string): string =>
  EXTENSION_BY_TYPE[mimeType] ?? "jpg";

const getSignedUrl = async (path: string): Promise<string> => {
  const { data, error } = await supabase.storage
    .from(MENU_IMAGE_BUCKET)
    .createSignedUrl(path, SIGNED_URL_TTL);
  if (error || !data?.signedUrl) throw new Error(error?.message ?? "Failed to get signed URL");
  return data.signedUrl;
};

export const useSignedMenuRecipeImage = (imagePath: string | null | undefined) =>
  useQuery({
    queryKey: menuImageQueryKey(imagePath),
    queryFn: () => getSignedUrl(imagePath!),
    enabled: !!imagePath,
    staleTime: SIGNED_URL_TTL * 1000 - 60_000, // 失効 1 分前に取り直す
  });

/** Storage のオブジェクトを消す。失敗しても参照は外れているので孤立ファイルが残るだけ。 */
export const removeMenuRecipeImageFiles = async (paths: readonly string[]): Promise<void> => {
  if (paths.length === 0) return;
  try {
    await supabase.storage.from(MENU_IMAGE_BUCKET).remove([...paths]);
  } catch {
    // ベストエフォート
  }
};

export interface UploadMenuRecipeImageInput {
  recipeId: string;
  file: File;
  oldImagePath: string | null;
}

/**
 * 圧縮 → アップロード → `menu_recipes.image_path` 更新 → 旧オブジェクト削除。
 * DB 更新に失敗した（レシピが消えていた場合も含む）ら新しいオブジェクトを戻す。
 */
export const uploadMenuRecipeImage = async ({
  recipeId,
  file,
  oldImagePath,
}: UploadMenuRecipeImageInput): Promise<string> => {
  requireOnline();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) throw new Error("Not authenticated");

  const uploadFile = await compressImageForUpload(file);
  if (uploadFile.size > MAX_UPLOAD_SIZE_BYTES) {
    throw new Error("Image exceeds the maximum upload size even after compression");
  }

  const householdId = await getCurrentHouseholdId(user.id);
  const path = `${householdId}/${recipeId}.${menuImageExtension(uploadFile.type)}`;

  const { error: uploadError } = await supabase.storage
    .from(MENU_IMAGE_BUCKET)
    .upload(path, uploadFile, { upsert: true, contentType: uploadFile.type });
  if (uploadError) throw new Error(uploadError.message);

  const { data, error: updateError } = await supabase
    .from("menu_recipes")
    .update({ image_path: path })
    .eq("id", recipeId)
    .select("id");
  if (updateError || (data ?? []).length === 0) {
    // 同じパスへの上書き（差し替え）のときは旧画像も消えているので戻さない
    if (path !== oldImagePath) await removeMenuRecipeImageFiles([path]);
    throw new Error(updateError?.message ?? "Menu recipe not found");
  }

  if (oldImagePath && oldImagePath !== path) await removeMenuRecipeImageFiles([oldImagePath]);
  return path;
};

export interface DeleteMenuRecipeImageInput {
  recipeId: string;
  imagePath: string;
}

export const deleteMenuRecipeImage = async ({
  recipeId,
  imagePath,
}: DeleteMenuRecipeImageInput): Promise<void> => {
  requireOnline();
  const { error } = await supabase
    .from("menu_recipes")
    .update({ image_path: null })
    .eq("id", recipeId);
  if (error) throw new Error(error.message);
  await removeMenuRecipeImageFiles([imagePath]);
};

const invalidateMenuImage = (qc: QueryClient, path: string | null): Promise<void> =>
  Promise.all([
    qc.invalidateQueries({ queryKey: MENUS_KEY }),
    ...(path ? [qc.invalidateQueries({ queryKey: menuImageQueryKey(path) })] : []),
  ]).then(() => undefined);

const useMenuImageErrorToast = (messageKey: "imageUploadError" | "imageDeleteError") => {
  const { toast } = useToast();
  const { t } = useTranslation("common");
  const { t: tMenu } = useTranslation("menu");
  return (error: Error) => {
    if (error instanceof OfflineError) toast(t("offlineError"), "error");
    else toast(tMenu(messageKey), "error");
  };
};

export const useUploadMenuRecipeImage = () => {
  const qc = useQueryClient();
  const onError = useMenuImageErrorToast("imageUploadError");
  return useMutation({
    mutationFn: uploadMenuRecipeImage,
    // 差し替えで同じパスになると signed URL のキャッシュが古い画像を指すため、パス単位でも無効化する
    onSuccess: (path) => invalidateMenuImage(qc, path),
    onError,
  });
};

export const useDeleteMenuRecipeImage = () => {
  const qc = useQueryClient();
  const onError = useMenuImageErrorToast("imageDeleteError");
  return useMutation({
    mutationFn: deleteMenuRecipeImage,
    onSuccess: (_data, { imagePath }) => invalidateMenuImage(qc, imagePath),
    onError,
  });
};
