import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { compressImageForUpload } from "@/lib/imageCompress";
import { OfflineError, requireOnline } from "@/lib/requireOnline";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast-context";

/**
 * 献立レシピ 1 品ごとの画像（docs/specs/features/agent-menu.md §4.6）。
 * Storage バケット `menu-images` に `<household_id>/<recipe_id>/<uuid>.<ext>` で置き、
 * `menu_recipes.image_path` にキーを持つ。表示は signed URL。
 */

const MENU_IMAGE_BUCKET = "menu-images";
const SIGNED_URL_TTL = 60 * 50; // 50 minutes
/** 圧縮後のアップロード上限（バケットの file_size_limit と同じ） */
const MAX_UPLOAD_SIZE_BYTES = 5 * 1024 * 1024;

const MENUS_KEY = ["menus"] as const;
const menuImageQueryKey = (path: string | null | undefined) => ["menu-image", path] as const;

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
    // 1 日に複数カードが並ぶので、オフライン時に各カードが何度も再試行しないよう抑える
    retry: 1,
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
  /** 画面が把握している現在の image_path。DB の値と違えば（他の端末で変わっていれば）保存しない */
  oldImagePath: string | null;
}

/** 画面の把握している image_path と DB の値が食い違った（他のメンバーが変更・レシピが消えた） */
export class MenuRecipeImageConflictError extends Error {
  constructor() {
    super("Menu recipe image was changed or the recipe no longer exists");
  }
}

/**
 * 圧縮 → 新しいキー `<household_id>/<recipe_id>/<uuid>.<ext>` へアップロード →
 * `image_path` を「旧パスのままなら」更新 → 旧オブジェクト削除。
 * 既存のオブジェクトは上書きしないので、途中で失敗しても元の写真は残る。
 * DB 更新に失敗した・0 行だった（変更済み / レシピが消えた）ら新しいオブジェクトを消す。
 */
export const uploadMenuRecipeImage = async ({
  recipeId,
  file,
  oldImagePath,
}: UploadMenuRecipeImageInput): Promise<string> => {
  requireOnline();
  // パスはレシピ自身の household から作る（check 制約がそれを要求する）。存在確認も兼ねる
  const { data: recipe, error: recipeError } = await supabase
    .from("menu_recipes")
    .select("household_id")
    .eq("id", recipeId)
    .maybeSingle();
  if (recipeError) throw new Error(recipeError.message);
  if (!recipe) throw new MenuRecipeImageConflictError();

  const uploadFile = await compressImageForUpload(file);
  if (uploadFile.size > MAX_UPLOAD_SIZE_BYTES) {
    throw new Error("Image exceeds the maximum upload size even after compression");
  }

  const path = `${recipe.household_id}/${recipeId}/${crypto.randomUUID()}.${menuImageExtension(uploadFile.type)}`;

  const { error: uploadError } = await supabase.storage
    .from(MENU_IMAGE_BUCKET)
    .upload(path, uploadFile, { upsert: false, contentType: uploadFile.type });
  if (uploadError) throw new Error(uploadError.message);

  const update = supabase.from("menu_recipes").update({ image_path: path }).eq("id", recipeId);
  const { data, error: updateError } = await (
    oldImagePath === null ? update.is("image_path", null) : update.eq("image_path", oldImagePath)
  ).select("id");
  if (updateError || (data ?? []).length === 0) {
    await removeMenuRecipeImageFiles([path]);
    if (updateError) throw new Error(updateError.message);
    throw new MenuRecipeImageConflictError();
  }

  if (oldImagePath) await removeMenuRecipeImageFiles([oldImagePath]);
  return path;
};

export interface DeleteMenuRecipeImageInput {
  recipeId: string;
  imagePath: string;
}

/** `image_path` が `imagePath` のままなら null にし、そのオブジェクトを消す。 */
export const deleteMenuRecipeImage = async ({
  recipeId,
  imagePath,
}: DeleteMenuRecipeImageInput): Promise<void> => {
  requireOnline();
  const { data, error } = await supabase
    .from("menu_recipes")
    .update({ image_path: null })
    .eq("id", recipeId)
    .eq("image_path", imagePath)
    .select("id");
  if (error) throw new Error(error.message);
  if ((data ?? []).length === 0) throw new MenuRecipeImageConflictError();
  await removeMenuRecipeImageFiles([imagePath]);
};

/**
 * 献立を取り直し、消したオブジェクトの signed URL キャッシュを捨てる。
 * 先に献立を取り直して image_path を新しい値にしてから捨てるので、消したパスの URL を取りに行かない。
 * （キーは差し替えのたびに変わるので、新しいパスの無効化は要らない）
 */
const refreshMenusAndForget = async (
  qc: QueryClient,
  removedPath: string | null,
): Promise<void> => {
  await qc.invalidateQueries({ queryKey: MENUS_KEY });
  if (removedPath) qc.removeQueries({ queryKey: menuImageQueryKey(removedPath) });
};

const useMenuImageErrorToast = (messageKey: "imageUploadError" | "imageDeleteError") => {
  const { toast } = useToast();
  const { t } = useTranslation("common");
  const { t: tMenu } = useTranslation("menu");
  return (error: Error) => {
    if (error instanceof OfflineError) toast(t("offlineError"), "error");
    else if (error instanceof MenuRecipeImageConflictError) toast(tMenu("imageConflict"), "error");
    else toast(tMenu(messageKey), "error");
  };
};

export const useUploadMenuRecipeImage = () => {
  const qc = useQueryClient();
  const onError = useMenuImageErrorToast("imageUploadError");
  return useMutation({
    mutationFn: uploadMenuRecipeImage,
    onSuccess: (_path, { oldImagePath }) => refreshMenusAndForget(qc, oldImagePath),
    onError: (error) => {
      onError(error);
      // 他の端末での変更と食い違った場合に最新の image_path を取り直す
      if (error instanceof MenuRecipeImageConflictError) void refreshMenusAndForget(qc, null);
    },
  });
};

export const useDeleteMenuRecipeImage = () => {
  const qc = useQueryClient();
  const onError = useMenuImageErrorToast("imageDeleteError");
  return useMutation({
    mutationFn: deleteMenuRecipeImage,
    onSuccess: (_data, { imagePath }) => refreshMenusAndForget(qc, imagePath),
    onError: (error) => {
      onError(error);
      if (error instanceof MenuRecipeImageConflictError) void refreshMenusAndForget(qc, null);
    },
  });
};
