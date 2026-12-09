import { UtensilsCrossed } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

interface MenuRecipeImageProps {
  /** 表示する画像の URL（signed URL）。無ければ食器アイコンを出す */
  src: string | null | undefined;
  alt?: string;
  className?: string;
}

/**
 * 献立レシピの画像。画像がない・読み込めないときは食器アイコンを出す
 * （agent-menu.md §4.6）。signed URL の取得は呼び出し側（MenuRecipeCard）が行う。
 */
export const MenuRecipeImage = ({ src, alt = "", className }: MenuRecipeImageProps) => {
  // 読み込みに失敗した URL を覚える。URL が変わればフォールバックは自然に外れる
  const [erroredUrl, setErroredUrl] = useState<string | null>(null);

  if (!src || erroredUrl === src) {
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
      src={src}
      alt={alt}
      className={cn("object-cover", className)}
      onError={() => setErroredUrl(src)}
    />
  );
};
