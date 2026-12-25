import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { FrozenBadge } from "@/components/atoms/FrozenBadge";
import { FreezingDurationFields } from "@/components/molecules/FreezingDurationFields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFreezingEvents, useSetLotFreezing } from "@/hooks/useLotFreezing";
import { cn } from "@/lib/utils";
import {
  areFreezingDurationsValid,
  type Category,
  type ExpiryStatus,
  type FreezingDurations,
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
  /** 実効期限の状態。渡すと期限切れ・期限間近を色で示す。 */
  expiryStatus?: ExpiryStatus;
}

export const LotFreezingControls = ({
  lot,
  item,
  category,
  expiryStatus,
}: LotFreezingControlsProps) => {
  const { t, i18n } = useTranslation("items");
  const { t: tc } = useTranslation("common");
  const mutation = useSetLotFreezing();
  const history = useFreezingEvents(lot.id, Boolean(lot.frozen_at));
  const frozen = isLotFrozen(lot);
  // カテゴリはロットより後に読み込まれることがあるため、入力されるまでは既定値を保持せず導出する。
  const [edited, setEdited] = useState<FreezingDurations | null>(null);
  const values = edited ?? {
    freezeDays: String(lot.freeze_days ?? category?.freeze_days ?? 30),
    thawDays: String(lot.thaw_days ?? category?.thaw_days ?? 2),
  };
  // 1点だけのロットは選ぶ余地がないため、入力欄を出さず常に全体を対象にする。
  const unitsId = useId();
  const [unitsText, setUnitsText] = useState(String(lot.units));
  const canSplit = lot.units > 1;
  const units = canSplit ? Number(unitsText) : lot.units;
  const unitsValid = !canSplit || (Number.isInteger(units) && units >= 1 && units <= lot.units);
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
        <p
          className={cn(
            "text-sm",
            expiryStatus === "expired" && "text-destructive",
            expiryStatus === "expiring-soon" && "text-warning",
          )}
        >
          {t("effectiveExpiryDate")}: {expiry ?? "—"}
        </p>
      )}
      {hasStock && (
        <>
          {canSplit && (
            <div className="space-y-2">
              <label htmlFor={unitsId} className="text-sm">
                {frozen ? t("thawUnits", { max: lot.units }) : t("freezeUnits", { max: lot.units })}
              </label>
              <Input
                id={unitsId}
                type="number"
                inputMode="numeric"
                min={1}
                max={lot.units}
                step={1}
                className="w-28"
                value={unitsText}
                disabled={mutation.isPending}
                aria-invalid={!unitsValid}
                aria-describedby={`${unitsId}-help`}
                onChange={(event) => setUnitsText(event.target.value)}
              />
              <div id={`${unitsId}-help`} className="space-y-1 text-xs text-muted-foreground">
                {!unitsValid && (
                  <p className="text-sm text-destructive">
                    {t("freezingUnitsInvalid", { max: lot.units })}
                  </p>
                )}
                {unitsValid && units < lot.units && (
                  <p>{t("freezingUnitsRest", { rest: lot.units - units })}</p>
                )}
                {(lot.opened_remaining ?? null) !== null && <p>{t("freezingUnitsOpened")}</p>}
              </div>
            </div>
          )}
          <FreezingDurationFields
            values={values}
            onChange={setEdited}
            thawOnly={frozen}
            disabled={mutation.isPending}
          />
          <Button
            type="button"
            variant="outline"
            disabled={mutation.isPending || !unitsValid || !areFreezingDurationsValid(values)}
            onClick={() =>
              mutation.mutate({
                lot,
                action: frozen ? "thawed" : "frozen",
                freezeDays: Number(values.freezeDays),
                thawDays: Number(values.thawDays),
                units,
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
