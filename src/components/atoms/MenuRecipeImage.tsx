import { UtensilsCrossed } from "lucide-react";
import { useState } from "react";

import { useSignedMenuRecipeImage } from "@/hooks/useMenuRecipeImage";
import { cn } from "@/lib/utils";

interface MenuRecipeImageProps {
  /** `menu_recipes.image_path`（`menu-images` バケットのキー） */
  imagePath: string | null | undefined;
  alt?: string;
  className?: string;
  /** 解決済みの URL（Story やプレビュー用）。渡すと signed URL を取りに行かない */
  src?: string;
}

/**
 * 献立レシピの画像。画像がない・読み込めないときは食器アイコンを出す
 * （agent-menu.md §4.6）。
 */
export const MenuRecipeImage = ({ imagePath, alt = "", className, src }: MenuRecipeImageProps) => {
  const { data: signedUrl } = useSignedMenuRecipeImage(src ? null : imagePath);
  const url = src ?? signedUrl;
  // 読み込みに失敗した URL を覚える。URL が変わればフォールバックは自然に外れる
  const [erroredUrl, setErroredUrl] = useState<string | null>(null);

  if (!url || erroredUrl === url || (!src && !imagePath)) {
    return (
      <div
        className={cn("flex items-center justify-center bg-muted", className)}
        data-testid="menu-recipe-image-fallback"
      >
        <UtensilsCrossed className="h-1/2 w-1/2 text-muted-foreground" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      className={cn("object-cover", className)}
      onError={() => setErroredUrl(url)}
    />
  );
};
