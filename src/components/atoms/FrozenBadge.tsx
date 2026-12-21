import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";

export const FrozenBadge = ({ count = 0 }: { count?: number }) => {
  const { t } = useTranslation("items");
  return count > 0 ? <Badge variant="outline">{t("frozenLots", { count })}</Badge> : null;
};
