import type { MenuApiDb } from "./db.ts";
import type { DetectedImage } from "./image.ts";

/**
 * レシピ画像の差し替え・削除（docs/specs/features/agent-menu.md §4.6）。
 * アプリの hook（src/hooks/useMenuRecipeImage.ts）と同じ手順にそろえる:
 *
 * 1. 現在の image_path を読む（レシピが無ければ not_found）
 * 2. 毎回新しいキー `<household>/<recipe>/<uuid>.<ext>` へ上書きなしでアップロード
 * 3. image_path が 1. で読んだ値のままなら更新（他のメンバー・エージェントが先に変えていたら conflict）
 * 4. 更新できなかったら新オブジェクトを消す。できたら旧オブジェクトを消す
 *
 * 既存オブジェクトは上書きしないので、途中で失敗しても元の画像は残る。
 * 消し損ねたオブジェクトは cleanup-menu-images が日次で回収する。
 */

interface ImageDb extends Pick<
  MenuApiDb,
  "getRecipeImagePath" | "uploadRecipeImage" | "updateRecipeImagePath" | "removeRecipeImages"
> {}

export type ReplaceRecipeImageResult =
  | { status: "ok"; imagePath: string }
  | { status: "not_found" }
  | { status: "conflict" };

export type DeleteRecipeImageResult =
  | { status: "ok"; deleted: boolean }
  | { status: "not_found" }
  | { status: "conflict" };

export const buildRecipeImagePath = (
  householdId: string,
  recipeId: string,
  extension: DetectedImage["extension"],
  uuid: string = crypto.randomUUID(),
): string => `${householdId}/${recipeId}/${uuid}.${extension}`;

export const replaceRecipeImage = async (
  db: ImageDb,
  householdId: string,
  recipeId: string,
  bytes: Uint8Array,
  image: DetectedImage,
  uuid?: string,
): Promise<ReplaceRecipeImageResult> => {
  const current = await db.getRecipeImagePath(householdId, recipeId);
  if (!current) return { status: "not_found" };

  const nextPath = buildRecipeImagePath(householdId, recipeId, image.extension, uuid);
  await db.uploadRecipeImage(nextPath, bytes, image.contentType);

  let updated: boolean;
  try {
    updated = await db.updateRecipeImagePath(householdId, recipeId, current.imagePath, nextPath);
  } catch (error) {
    await db.removeRecipeImages([nextPath]);
    throw error;
  }
  if (!updated) {
    await db.removeRecipeImages([nextPath]);
    // 0 行: その間にレシピが消えたか、別の操作が画像を変えた
    const after = await db.getRecipeImagePath(householdId, recipeId);
    return after ? { status: "conflict" } : { status: "not_found" };
  }

  if (current.imagePath) await db.removeRecipeImages([current.imagePath]);
  return { status: "ok", imagePath: nextPath };
};

export const deleteRecipeImage = async (
  db: ImageDb,
  householdId: string,
  recipeId: string,
): Promise<DeleteRecipeImageResult> => {
  const current = await db.getRecipeImagePath(householdId, recipeId);
  if (!current) return { status: "not_found" };
  if (!current.imagePath) return { status: "ok", deleted: false };

  const updated = await db.updateRecipeImagePath(householdId, recipeId, current.imagePath, null);
  if (!updated) {
    const after = await db.getRecipeImagePath(householdId, recipeId);
    if (!after) return { status: "not_found" };
    // 別の操作が先に消していた: 望んだ状態なので成功扱い
    if (after.imagePath === null) return { status: "ok", deleted: false };
    return { status: "conflict" };
  }
  await db.removeRecipeImages([current.imagePath]);
  return { status: "ok", deleted: true };
};
