import { useId } from "react";
import { useTranslation } from "react-i18next";

import { Input } from "@/components/ui/input";
import { type FreezingDurations, freezingDurationSchema } from "@/types/item";

interface FreezingDurationFieldsProps {
  values: FreezingDurations;
  onChange: (values: FreezingDurations) => void;
  thawOnly?: boolean;
  disabled?: boolean;
}

export const FreezingDurationFields = ({
  values,
  onChange,
  thawOnly = false,
  disabled,
}: FreezingDurationFieldsProps) => {
  const { t } = useTranslation("items");
  const id = useId();
  const fields = thawOnly ? (["thawDays"] as const) : (["freezeDays", "thawDays"] as const);
  return (
    <div className="space-y-2">
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {t("freezingEstimateHelp")}
      </p>
      <div className="flex flex-wrap gap-4">
        {fields.map((field) => {
          const invalid = !freezingDurationSchema.safeParse(values[field]).success;
          return (
            <div key={field} className="space-y-2">
              <label htmlFor={`${id}-${field}`} className="text-sm">
                {t(field)}
              </label>
              <Input
                id={`${id}-${field}`}
                type="number"
                min={1}
                max={3650}
                step={1}
                className="w-28"
                value={values[field]}
                disabled={disabled}
                aria-invalid={invalid}
                aria-describedby={`${id}-help${invalid ? ` ${id}-${field}-error` : ""}`}
                onChange={(event) => onChange({ ...values, [field]: event.target.value })}
              />
              {invalid && (
                <p id={`${id}-${field}-error`} className="text-sm text-destructive">
                  {t("freezingDurationInvalid")}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
