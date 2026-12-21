import { useState } from "react";
import { useTranslation } from "react-i18next";

import { FrozenBadge } from "@/components/atoms/FrozenBadge";
import { FreezingDurationFields } from "@/components/molecules/FreezingDurationFields";
import { Button } from "@/components/ui/button";
import { useFreezingEvents, useSetLotFreezing } from "@/hooks/useLotFreezing";
import {
  areFreezingDurationsValid,
  type Category,
  getLotEffectiveExpiry,
  getLotRemainingAmount,
  isLotFrozen,
  type Item,
  type ItemLot,
  resolveItemType,
} from "@/types/item";

interface LotFreezingControlsProps {
  lot: ItemLot;
  item: Item;
  category?: Category;
}

export const LotFreezingControls = ({ lot, item, category }: LotFreezingControlsProps) => {
  const { t, i18n } = useTranslation("items");
  const { t: tc } = useTranslation("common");
  const mutation = useSetLotFreezing();
  const history = useFreezingEvents(lot.id, Boolean(lot.frozen_at));
  const frozen = isLotFrozen(lot);
  const [values, setValues] = useState({
    freezeDays: String(lot.freeze_days ?? category?.freeze_days ?? 30),
    thawDays: String(lot.thaw_days ?? category?.thaw_days ?? 2),
  });
  const expiry = getLotEffectiveExpiry(lot);
  const hasStock =
    getLotRemainingAmount(lot.units, item.content_amount, lot.opened_remaining ?? null) > 0;
  if (resolveItemType(item, category) !== "food") return null;
  return (
    <div className="mt-4 space-y-2 border-t pt-4">
      <FrozenBadge count={frozen ? 1 : 0} />
      {lot.frozen_at && (
        <p className="text-sm">
          {t("frozenAt")}: {new Date(lot.frozen_at).toLocaleString(i18n.language)}
        </p>
      )}
      {lot.thawed_at && (
        <p className="text-sm">
          {t("thawedAt")}: {new Date(lot.thawed_at).toLocaleString(i18n.language)}
        </p>
      )}
      {lot.frozen_at && (
        <p className="text-sm">
          {t("effectiveExpiryDate")}: {expiry ?? "—"}
        </p>
      )}
      {hasStock && (
        <>
          <FreezingDurationFields
            values={values}
            onChange={setValues}
            thawOnly={frozen}
            disabled={mutation.isPending}
          />
          <Button
            type="button"
            variant="outline"
            disabled={mutation.isPending || !areFreezingDurationsValid(values)}
            onClick={() =>
              mutation.mutate({
                lot,
                action: frozen ? "thawed" : "frozen",
                freezeDays: Number(values.freezeDays),
                thawDays: Number(values.thawDays),
              })
            }
          >
            {frozen ? t("thawLot") : t("freezeLot")}
          </Button>
        </>
      )}
      {history.isError ? (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{tc("unknownError")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void history.refetch()}>
            {tc("retry")}
          </Button>
        </div>
      ) : (
        history.data &&
        history.data.length > 0 && (
          <details>
            <summary className="cursor-pointer py-2 text-sm">{t("freezingHistory")}</summary>
            <ul className="space-y-2 text-xs text-muted-foreground">
              {history.data.map((event) => (
                <li key={event.id}>
                  {event.action === "frozen" ? t("freezeLot") : t("thawLot")}:{" "}
                  {new Date(event.occurred_at).toLocaleString(i18n.language)} ·{" "}
                  {t("effectiveExpiryDate")}: {event.effective_expiry_date}
                </li>
              ))}
            </ul>
          </details>
        )
      )}
    </div>
  );
};
