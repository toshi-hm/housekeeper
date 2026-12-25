import { createFileRoute, Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BarChart2,
  Bell,
  Bot,
  ChevronRight,
  ClipboardCheck,
  Download,
  Globe,
  History,
  KeyRound,
  ListPlus,
  MapPin,
  Moon,
  Plus,
  Ruler,
  Shield,
  Tag,
  Tags,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { LanguageToggle } from "@/components/atoms/LanguageToggle";
import { Skeleton } from "@/components/atoms/Skeleton";
import { Spinner } from "@/components/atoms/Spinner";
import { ThemeToggle } from "@/components/atoms/ThemeToggle";
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog";
import { DataExportPanel } from "@/components/organisms/DataExportPanel";
import { DataImportPanel } from "@/components/organisms/DataImportPanel";
import { NotificationSettings } from "@/components/organisms/NotificationSettings";
import { SecurityQuestionSettings } from "@/components/organisms/SecurityQuestionSettings";
import { SecuritySettings } from "@/components/organisms/SecuritySettings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useCreateCustomUnit, useCustomUnits, useDeleteCustomUnit } from "@/hooks/useCustomUnits";
import { useUpdateUserSettings, useUserSettings } from "@/hooks/useUserSettings";
import { isImeKeyEvent } from "@/lib/ime";
import { OfflineError } from "@/lib/requireOnline";
import { useToast } from "@/lib/toast-context";
import {
  CONTENT_UNITS,
  DEFAULT_AUTO_ARCHIVE_AFTER_DAYS,
  DEFAULT_STOCKTAKE_ALERT_DAYS,
} from "@/types/item";

type NumericField =
  "warningDays" | "forecastDays" | "monthlyBudget" | "autoArchiveDays" | "stocktakeAlertDays";

export const SettingsPage = () => {
  const { t } = useTranslation("settings");
  const navigate = useNavigate();
  const matches = useRouterState({ select: (s) => s.matches });
  const isChildActive = matches.some(
    (m) =>
      m.routeId === "/_auth/settings/categories" ||
      m.routeId === "/_auth/settings/locations" ||
      m.routeId === "/_auth/settings/tags" ||
      m.routeId === "/_auth/settings/archived-items" ||
      m.routeId === "/_auth/settings/purchase-history" ||
      m.routeId === "/_auth/settings/household" ||
      m.routeId === "/_auth/settings/agent-api",
  );
  const {
    data: settings,
    isLoading,
    isError: isSettingsError,
    refetch: refetchSettings,
  } = useUserSettings();
  const updateSettings = useUpdateUserSettings();
  const {
    data: customUnits = [],
    isLoading: isLoadingCustomUnits,
    isError: isCustomUnitsError,
    refetch: refetchCustomUnits,
  } = useCustomUnits();
  const createCustomUnit = useCreateCustomUnit();
  const deleteCustomUnit = useDeleteCustomUnit();
  const { toast } = useToast();
  const [warningDays, setWarningDays] = useState<string | null>(null);
  // #1203: 数値入力の検証エラー（フィールド単位のインライン表示用）
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<NumericField, string>>>({});
  const setFieldError = (field: NumericField, message: string | undefined) =>
    setFieldErrors((prev) => ({ ...prev, [field]: message }));
  const [newUnitName, setNewUnitName] = useState("");
  const [deletingUnitId, setDeletingUnitId] = useState<string | null>(null);
  const [unitToDelete, setUnitToDelete] = useState<{ id: string; name: string } | null>(null);
  const warningDaysValue =
    warningDays ??
    (settings?.expiry_warning_days !== undefined ? String(settings.expiry_warning_days) : "");
  const [autoArchiveDays, setAutoArchiveDays] = useState<string | null>(null);
  const autoArchiveEnabled = (settings?.auto_archive_after_days ?? null) !== null;
  const autoArchiveDaysValue =
    autoArchiveDays ??
    (settings?.auto_archive_after_days !== null && settings?.auto_archive_after_days !== undefined
      ? String(settings.auto_archive_after_days)
      : String(DEFAULT_AUTO_ARCHIVE_AFTER_DAYS));
  const [forecastDays, setForecastDays] = useState<string | null>(null);
  const forecastDaysValue =
    forecastDays ??
    (settings?.low_stock_forecast_days !== undefined
      ? String(settings.low_stock_forecast_days)
      : "");
  const [stocktakeAlertDays, setStocktakeAlertDays] = useState<string | null>(null);
  const stocktakeAlertDaysValue =
    stocktakeAlertDays ??
    (settings?.stocktake_alert_days !== undefined
      ? String(settings.stocktake_alert_days)
      : String(DEFAULT_STOCKTAKE_ALERT_DAYS));
  const [monthlyBudget, setMonthlyBudget] = useState<string | null>(null);
  const monthlyBudgetValue =
    monthlyBudget ??
    (settings?.monthly_budget !== null && settings?.monthly_budget !== undefined
      ? String(settings.monthly_budget)
      : "");

  const handleLanguageChange = async (lang: "ja" | "en") => {
    try {
      await updateSettings.mutateAsync({ language: lang });
      toast(t("saveSuccess"), "success");
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleDefaultUnitChange = async (unit: string) => {
    try {
      await updateSettings.mutateAsync({ default_unit: unit });
      toast(t("saveSuccess"), "success");
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleWarningDaysChange = async (days: number) => {
    if (isNaN(days) || days < 1 || days > 30) {
      toast(t("invalidWarningDays"), "error");
      setFieldError("warningDays", t("invalidWarningDays"));
      setWarningDays(null);
      return;
    }
    setFieldError("warningDays", undefined);
    if (days === settings?.expiry_warning_days) {
      setWarningDays(null);
      return;
    }
    try {
      await updateSettings.mutateAsync({ expiry_warning_days: days });
      setWarningDays(null);
      toast(t("saveSuccess"), "success");
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleAutoArchiveToggle = async (enabled: boolean) => {
    try {
      await updateSettings.mutateAsync({
        auto_archive_after_days: enabled
          ? (settings?.auto_archive_after_days ?? DEFAULT_AUTO_ARCHIVE_AFTER_DAYS)
          : null,
      });
      setAutoArchiveDays(null);
      toast(t("saveSuccess"), "success");
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleAutoArchiveDaysChange = async (days: number) => {
    if (isNaN(days) || days < 1 || days > 365) {
      toast(t("invalidAutoArchiveDays"), "error");
      setFieldError("autoArchiveDays", t("invalidAutoArchiveDays"));
      setAutoArchiveDays(null);
      return;
    }
    setFieldError("autoArchiveDays", undefined);
    if (days === settings?.auto_archive_after_days) {
      setAutoArchiveDays(null);
      return;
    }
    try {
      await updateSettings.mutateAsync({ auto_archive_after_days: days });
      setAutoArchiveDays(null);
      toast(t("saveSuccess"), "success");
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleForecastDaysChange = async (days: number) => {
    if (isNaN(days) || days < 0 || days > 90) {
      toast(t("invalidLowStockForecastDays"), "error");
      setFieldError("forecastDays", t("invalidLowStockForecastDays"));
      setForecastDays(null);
      return;
    }
    setFieldError("forecastDays", undefined);
    if (days === settings?.low_stock_forecast_days) {
      setForecastDays(null);
      return;
    }
    try {
      await updateSettings.mutateAsync({ low_stock_forecast_days: days });
      setForecastDays(null);
      toast(t("saveSuccess"), "success");
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleMonthlyBudgetChange = async (value: string) => {
    const trimmed = value.trim();
    // 未入力 = 未設定（null）に戻す（#991: BudgetBannerを非表示にする）
    const amount = trimmed === "" ? null : Number(trimmed);
    // 0は「未設定」と見た目上区別できず、computeBudgetStatus側でも未設定と
    // 同一視されてBudgetBannerが表示されないため、無効値として弾く（#1046）。
    if (amount !== null && (isNaN(amount) || amount <= 0)) {
      toast(t("invalidMonthlyBudget"), "error");
      setFieldError("monthlyBudget", t("invalidMonthlyBudget"));
      setMonthlyBudget(null);
      return;
    }
    setFieldError("monthlyBudget", undefined);
    if (amount === (settings?.monthly_budget ?? null)) {
      setMonthlyBudget(null);
      return;
    }
    try {
      await updateSettings.mutateAsync({ monthly_budget: amount });
      setMonthlyBudget(null);
      toast(t("saveSuccess"), "success");
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleCreateCustomUnit = async () => {
    if (!newUnitName.trim()) return;
    try {
      await createCustomUnit.mutateAsync(newUnitName.trim());
      setNewUnitName("");
      toast(t("common:saveSuccess"), "success");
    } catch {
      // error toast is handled by the mutation's onError
    }
  };

  const handleDeleteCustomUnit = async (id: string) => {
    setDeletingUnitId(id);
    try {
      await deleteCustomUnit.mutateAsync(id);
      toast(t("common:deleteSuccess"), "success");
    } catch {
      // error toast is handled by the mutation's onError
    } finally {
      setDeletingUnitId(null);
    }
  };

  const handleStocktakeAlertEnabledChange = async (enabled: boolean) => {
    try {
      await updateSettings.mutateAsync({ stocktake_alert_enabled: enabled });
      toast(t("saveSuccess"), "success");
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleStocktakeAlertDaysChange = async (days: number) => {
    if (isNaN(days) || days < 1 || days > 365) {
      toast(t("invalidStocktakeAlertDays"), "error");
      setFieldError("stocktakeAlertDays", t("invalidStocktakeAlertDays"));
      setStocktakeAlertDays(null);
      return;
    }
    setFieldError("stocktakeAlertDays", undefined);
    if (days === settings?.stocktake_alert_days) {
      setStocktakeAlertDays(null);
      return;
    }
    try {
      await updateSettings.mutateAsync({ stocktake_alert_days: days });
      setStocktakeAlertDays(null);
      toast(t("saveSuccess"), "success");
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  if (isChildActive) {
    return <Outlet />;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <ConfirmDialog
        open={!!unitToDelete}
        title={t("deleteCustomUnit")}
        message={t("deleteCustomUnitConfirm", { name: unitToDelete?.name ?? "" })}
        confirmLabel={t("common:delete")}
        isConfirming={deletingUnitId !== null}
        onConfirm={() => {
          if (!unitToDelete) return;
          const { id } = unitToDelete;
          setUnitToDelete(null);
          void handleDeleteCustomUnit(id);
        }}
        onCancel={() => setUnitToDelete(null)}
      />

      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          aria-label={t("common:back")}
          onClick={() => void navigate({ to: "/" })}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <h1 className="text-xl font-bold">{t("title")}</h1>
      </div>

      {isLoading ? (
        <div className="space-y-6">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-10 w-full rounded-md" />
            </div>
          ))}
        </div>
      ) : isSettingsError ? (
        <div
          role="alert"
          className="space-y-4 rounded-lg border border-destructive p-4 text-destructive"
        >
          <p className="font-medium">{t("loadError")}</p>
          <Button variant="outline" onClick={() => void refetchSettings()}>
            {t("common:retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Language */}
          <section>
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <Globe className="h-4 w-4" />
              {t("language")}
            </h2>
            <LanguageToggle
              value={settings?.language ?? "ja"}
              onChange={(lang) => {
                void handleLanguageChange(lang as "ja" | "en");
              }}
            />
          </section>

          {/* Theme */}
          <section>
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <Moon className="h-4 w-4" />
              {t("theme")}
            </h2>
            <ThemeToggle />
          </section>

          {/* Expiry warning days */}
          <section>
            <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
              {t("expiryWarningDays")}
            </h2>
            <p className="mb-2 text-xs text-muted-foreground">{t("expiryWarningDaysHelp")}</p>
            <div className="flex items-center gap-2">
              <Input
                id="expiry_warning_days"
                aria-invalid={!!fieldErrors.warningDays}
                aria-describedby={fieldErrors.warningDays ? "expiry_warning_days-error" : undefined}
                type="number"
                min={1}
                max={30}
                value={warningDaysValue}
                className="w-24"
                onChange={(e) => setWarningDays(e.target.value)}
                onBlur={(e) => {
                  void handleWarningDaysChange(parseInt(e.target.value, 10));
                }}
              />
              <Label htmlFor="expiry_warning_days">{t("daysBefore")}</Label>
            </div>
            {fieldErrors.warningDays && (
              <p
                id="expiry_warning_days-error"
                role="alert"
                className="mt-2 text-sm text-destructive"
              >
                {fieldErrors.warningDays}
              </p>
            )}
          </section>

          {/* Low-stock forecast days (#68, #392) */}
          <section>
            <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
              {t("lowStockForecastDays")}
            </h2>
            <p className="mb-2 text-xs text-muted-foreground">{t("lowStockForecastDaysHelp")}</p>
            <div className="flex items-center gap-2">
              <Input
                id="low_stock_forecast_days"
                aria-invalid={!!fieldErrors.forecastDays}
                aria-describedby={
                  fieldErrors.forecastDays ? "low_stock_forecast_days-error" : undefined
                }
                type="number"
                min={0}
                max={90}
                value={forecastDaysValue}
                className="w-24"
                onChange={(e) => setForecastDays(e.target.value)}
                onBlur={(e) => {
                  void handleForecastDaysChange(parseInt(e.target.value, 10));
                }}
              />
              <Label htmlFor="low_stock_forecast_days">{t("daysBefore")}</Label>
            </div>
            {fieldErrors.forecastDays && (
              <p
                id="low_stock_forecast_days-error"
                role="alert"
                className="mt-2 text-sm text-destructive"
              >
                {fieldErrors.forecastDays}
              </p>
            )}
          </section>

          {/* Monthly budget (#991) */}
          <section>
            <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
              {t("monthlyBudget")}
            </h2>
            <p className="mb-2 text-xs text-muted-foreground">{t("monthlyBudgetHelp")}</p>
            <div className="flex items-center gap-2">
              <Input
                id="monthly_budget"
                aria-invalid={!!fieldErrors.monthlyBudget}
                aria-describedby={fieldErrors.monthlyBudget ? "monthly_budget-error" : undefined}
                type="number"
                min={1}
                value={monthlyBudgetValue}
                className="w-32"
                onChange={(e) => setMonthlyBudget(e.target.value)}
                onBlur={(e) => {
                  void handleMonthlyBudgetChange(e.target.value);
                }}
              />
              <Label htmlFor="monthly_budget">{t("monthlyBudgetUnit")}</Label>
            </div>
            {fieldErrors.monthlyBudget && (
              <p id="monthly_budget-error" role="alert" className="mt-2 text-sm text-destructive">
                {fieldErrors.monthlyBudget}
              </p>
            )}
          </section>

          {/* Default unit */}
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <Ruler className="h-4 w-4" />
              {t("defaultUnit")}
            </h2>
            <Select
              className="w-32"
              value={settings?.default_unit ?? "mL"}
              onChange={(e) => {
                void handleDefaultUnitChange(e.target.value);
              }}
            >
              {CONTENT_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </Select>
          </section>

          {/* Custom units */}
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <ListPlus className="h-4 w-4" />
              {t("customUnits")}
            </h2>
            <p className="mb-2 text-xs text-muted-foreground">{t("customUnitsHelp")}</p>
            <div className="space-y-2">
              <div className="flex gap-2">
                <Input
                  value={newUnitName}
                  onChange={(e) => setNewUnitName(e.target.value)}
                  placeholder={t("customUnitName")}
                  maxLength={40}
                  disabled={createCustomUnit.isPending}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !isImeKeyEvent(e)) void handleCreateCustomUnit();
                  }}
                />
                <Button
                  onClick={() => {
                    void handleCreateCustomUnit();
                  }}
                  disabled={createCustomUnit.isPending || !newUnitName.trim()}
                  size="icon"
                  aria-label={t("common:add")}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {isLoadingCustomUnits ? (
                <Skeleton className="h-8 w-full rounded-md" />
              ) : isCustomUnitsError ? (
                <div
                  role="alert"
                  className="space-y-2 rounded-lg border border-destructive p-4 text-sm text-destructive"
                >
                  <p>{t("customUnitsLoadError")}</p>
                  <Button variant="outline" size="sm" onClick={() => void refetchCustomUnits()}>
                    {t("common:retry")}
                  </Button>
                </div>
              ) : customUnits.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("noCustomUnits")}</p>
              ) : (
                <ul className="flex flex-wrap gap-2">
                  {customUnits.map((unit) => (
                    <li
                      key={unit.id}
                      className="flex items-center gap-2 rounded-full border bg-muted/50 px-4 py-2 text-sm"
                    >
                      {unit.name}
                      <button
                        type="button"
                        aria-label={t("common:delete")}
                        className="-my-4 -mr-4 flex h-11 w-11 items-center justify-center text-muted-foreground hover:text-destructive disabled:opacity-40"
                        disabled={deletingUnitId === unit.id}
                        onClick={() => setUnitToDelete({ id: unit.id, name: unit.name })}
                      >
                        {deletingUnitId === unit.id ? (
                          <Spinner className="h-3 w-3" />
                        ) : (
                          <X className="h-3 w-3" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* Notification Settings */}
          <section>
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <Bell className="h-4 w-4" />
              {t("notifications")}
            </h2>
            <NotificationSettings />
          </section>

          {/* Auto-archive expired items (#419) */}
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <Archive className="h-4 w-4" />
              {t("autoArchive")}
            </h2>
            <p className="mb-2 text-xs text-muted-foreground">{t("autoArchiveHelp")}</p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="rounded"
                checked={autoArchiveEnabled}
                onChange={(e) => {
                  void handleAutoArchiveToggle(e.target.checked);
                }}
              />
              {t("autoArchiveEnable")}
            </label>
            {autoArchiveEnabled && (
              <>
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    id="auto_archive_days"
                    aria-invalid={!!fieldErrors.autoArchiveDays}
                    aria-describedby={
                      fieldErrors.autoArchiveDays ? "auto_archive_days-error" : undefined
                    }
                    type="number"
                    min={1}
                    max={365}
                    value={autoArchiveDaysValue}
                    className="w-24"
                    onChange={(e) => setAutoArchiveDays(e.target.value)}
                    onBlur={(e) => {
                      void handleAutoArchiveDaysChange(parseInt(e.target.value, 10));
                    }}
                  />
                  <Label htmlFor="auto_archive_days">{t("daysAfterExpiry")}</Label>
                </div>
                {fieldErrors.autoArchiveDays && (
                  <p
                    id="auto_archive_days-error"
                    role="alert"
                    className="mt-2 text-sm text-destructive"
                  >
                    {fieldErrors.autoArchiveDays}
                  </p>
                )}
              </>
            )}
            <Link
              to="/settings/archived-items"
              className="mt-4 flex items-center justify-between rounded-lg border p-4 hover:bg-muted/50"
            >
              <div className="flex items-center gap-4">
                <ArchiveRestore className="h-5 w-5 text-muted-foreground" />
                <span>{t("archivedItems")}</span>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            </Link>
          </section>

          {/* Data export */}
          <section>
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <Download className="h-4 w-4" />
              {t("exportDataSection")}
            </h2>
            <DataExportPanel />
          </section>

          {/* Data import (restore) */}
          <section>
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <Upload className="h-4 w-4" />
              {t("importDataSection")}
            </h2>
            <DataImportPanel />
          </section>

          {/* Security question (password recovery, #850) */}
          <section>
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <KeyRound className="h-4 w-4" />
              {t("auth:securityQuestion")}
            </h2>
            <SecurityQuestionSettings />
          </section>

          {/* Security (MFA) */}
          <section>
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <Shield className="h-4 w-4" />
              {t("security")}
            </h2>
            <SecuritySettings />
          </section>

          {/* Stocktake (棚卸し) settings (#375) */}
          <section>
            <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <ClipboardCheck className="h-4 w-4" />
              {t("stocktake")}
            </h2>
            <div className="space-y-4 rounded-lg border p-4">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings?.stocktake_alert_enabled ?? false}
                  onChange={(e) => void handleStocktakeAlertEnabledChange(e.target.checked)}
                  className="rounded"
                />
                {t("stocktakeAlertEnabled")}
              </label>
              <div>
                <Label htmlFor="stocktake_alert_days">{t("stocktakeAlertDays")}</Label>
                <p className="mb-2 text-xs text-muted-foreground">{t("stocktakeAlertDaysHelp")}</p>
                <div className="flex items-center gap-2">
                  <Input
                    id="stocktake_alert_days"
                    aria-invalid={!!fieldErrors.stocktakeAlertDays}
                    aria-describedby={
                      fieldErrors.stocktakeAlertDays ? "stocktake_alert_days-error" : undefined
                    }
                    type="number"
                    min={1}
                    max={365}
                    value={stocktakeAlertDaysValue}
                    className="w-24"
                    onChange={(e) => setStocktakeAlertDays(e.target.value)}
                    onBlur={(e) => {
                      void handleStocktakeAlertDaysChange(parseInt(e.target.value, 10));
                    }}
                  />
                  <Label htmlFor="stocktake_alert_days">{t("daysUnit")}</Label>
                </div>
                {fieldErrors.stocktakeAlertDays && (
                  <p
                    id="stocktake_alert_days-error"
                    role="alert"
                    className="mt-2 text-sm text-destructive"
                  >
                    {fieldErrors.stocktakeAlertDays}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Master data links */}
          <section>
            <h2 className="mb-4 text-sm font-semibold text-muted-foreground">{t("masterData")}</h2>
            <div className="divide-y rounded-lg border">
              <Link
                to="/settings/categories"
                className="flex items-center justify-between p-4 hover:bg-muted/50"
              >
                <div className="flex items-center gap-4">
                  <Tag className="h-5 w-5 text-muted-foreground" />
                  <span>{t("categories")}</span>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
              <Link
                to="/settings/locations"
                className="flex items-center justify-between p-4 hover:bg-muted/50"
              >
                <div className="flex items-center gap-4">
                  <MapPin className="h-5 w-5 text-muted-foreground" />
                  <span>{t("storageLocations")}</span>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
              <Link
                to="/settings/tags"
                className="flex items-center justify-between p-4 hover:bg-muted/50"
              >
                <div className="flex items-center gap-4">
                  <Tags className="h-5 w-5 text-muted-foreground" />
                  <span>{t("tags")}</span>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            </div>
          </section>

          {/* Stats (moved out of the bottom nav, agent-menu.md R1) & AI agent integration */}
          <section>
            <div className="divide-y rounded-lg border">
              <Link to="/stats" className="flex items-center justify-between p-4 hover:bg-muted/50">
                <div className="flex items-center gap-4">
                  <BarChart2 className="h-5 w-5 text-muted-foreground" />
                  <span>{t("common:navStats")}</span>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
              <Link
                to="/settings/agent-api"
                className="flex items-center justify-between p-4 hover:bg-muted/50"
              >
                <div className="flex items-center gap-4">
                  <Bot className="h-5 w-5 text-muted-foreground" />
                  <span>{t("menu:agentApiTitle")}</span>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            </div>
          </section>

          {/* Purchase history */}
          <section>
            <div className="divide-y rounded-lg border">
              <Link
                to="/settings/purchase-history"
                className="flex items-center justify-between p-4 hover:bg-muted/50"
              >
                <div className="flex items-center gap-4">
                  <History className="h-5 w-5 text-muted-foreground" />
                  <span>{t("purchaseHistory")}</span>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            </div>
          </section>

          <section>
            <div className="divide-y rounded-lg border">
              <Link
                to="/settings/household"
                className="flex items-center justify-between p-4 hover:bg-muted/50"
              >
                <div className="flex items-center gap-4">
                  <Users className="h-5 w-5 text-muted-foreground" />
                  <span>{t("householdTitle")}</span>
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export const Route = createFileRoute("/_auth/settings")({
  component: SettingsPage,
});
