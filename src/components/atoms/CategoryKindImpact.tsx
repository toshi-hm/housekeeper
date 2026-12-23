import { useTranslation } from "react-i18next";

import type { ItemType } from "@/types/item";

interface CategoryKindImpactProps {
  id: string;
  /** 変更後の種別。 */
  kind: ItemType;
  /** 影響を受ける在庫の件数。 */
  count: number;
}

/** カテゴリの種別を変えたときに、影響を受ける在庫の件数を知らせる注意書き。 */
export const CategoryKindImpact = ({ id, kind, count }: CategoryKindImpactProps) => {
  const { t } = useTranslation("settings");
  return (
    <p id={id} role="status" className="text-xs text-warning">
      {t(kind === "daily_goods" ? "categoryKindImpactToDailyGoods" : "categoryKindImpactToFood", {
        count,
      })}
    </p>
  );
};
