import { Bell, Loader2, Mail, Recycle, Send } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/components/atoms/Skeleton";
import { NotificationFailureHistory } from "@/components/organisms/NotificationFailureHistory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useNotificationFailures } from "@/hooks/useNotificationFailures";
import {
  subscribePush,
  unsubscribePush,
  useDevicePushSubscribed,
  useNotificationPreferences,
  useTestNotification,
  useUpdateNotificationPreferences,
} from "@/hooks/useNotificationPreferences";
import { OfflineError } from "@/lib/requireOnline";
import { listAvailableTimezones } from "@/lib/timezone";
import { useToast } from "@/lib/toast-context";
import type { NotificationPreferences } from "@/types/user";

/**
 * notify_at の表示を "HH:00" に丸める。
 * 配信は毎時0分実行のcronで時単位でしか判定されないため、
 * 過去に分単位で保存された値が残っていても表示上は時単位に揃える (#708)
 */
const toHourOnly = (value: string): string => {
  const hour = parseInt(value.split(":")[0] ?? "", 10);
  if (isNaN(hour) || hour < 0 || hour > 23) return "08:00";
  return `${hour.toString().padStart(2, "0")}:00`;
};

/**
 * 保存済みの設定を読み込むまでフォームを出さない。先に出すと既定値が下書きに残り、
 * 欄を離れただけで保存済みの値を上書きしてしまう (#1458)。
 */
export const NotificationSettings = () => {
  const { t } = useTranslation("notifications");
  const { data: prefs, isError, fetchStatus, refetch } = useNotificationPreferences();

  if (prefs !== undefined) return <NotificationSettingsForm prefs={prefs} />;
  if (isError || fetchStatus === "paused") {
    return (
      <div role="alert" className="space-y-4 py-6 text-center">
        <p className="text-sm text-destructive">{t("settingsLoadError")}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void refetch()}>
          {t("common:retry")}
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-6" role="status" aria-label={t("common:loading")}>
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
};

interface NotificationSettingsFormProps {
  /** 一度も保存していなければ null */
  prefs: NotificationPreferences | null;
}

const NotificationSettingsForm = ({ prefs }: NotificationSettingsFormProps) => {
  const { t } = useTranslation("notifications");
  const failures = useNotificationFailures();
  const updatePrefs = useUpdateNotificationPreferences();
  const testNotification = useTestNotification();
  const { toast } = useToast();
  const [isPushLoading, setIsPushLoading] = useState(false);
  const [emailAddressError, setEmailAddressError] = useState("");
  const [thresholdDaysError, setThresholdDaysError] = useState("");
  const [notifyAtError, setNotifyAtError] = useState("");
  /** 保存中に選んだ値を表示するための下書き。保存中でなければ null。 */
  const [timezoneDraft, setTimezoneDraft] = useState<string | null>(null);
  // 検証失敗時に保存済みの値へ表示を戻すため、制御コンポーネントとして保持する (#918)
  const [emailAddressDraft, setEmailAddressDraft] = useState(prefs?.email_address ?? "");
  const [thresholdDaysDraft, setThresholdDaysDraft] = useState(String(prefs?.threshold_days ?? 3));
  const [notifyAtDraft, setNotifyAtDraft] = useState(toHourOnly(prefs?.notify_at ?? "08:00"));

  const isPushSupported =
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window;

  const devicePush = useDevicePushSubscribed(isPushSupported && !!prefs?.push_enabled);

  /** ログインし直した端末や 2 台目の端末を、設定を変えずに登録する（#1461） */
  const handleRegisterDevice = async () => {
    setIsPushLoading(true);
    try {
      if ((await Notification.requestPermission()) !== "granted") {
        toast(t("pushPermissionDenied"), "error");
        return;
      }
      await subscribePush();
      await devicePush.refetch();
      toast(t("pushDeviceRegistered"), "success");
    } catch (err) {
      toast(
        err instanceof OfflineError ? t("common:offlineError") : t("common:unknownError"),
        "error",
      );
    } finally {
      setIsPushLoading(false);
    }
  };

  const handlePushToggle = async () => {
    if (!isPushSupported) return;
    setIsPushLoading(true);
    const wasEnabled = !!prefs?.push_enabled;
    try {
      if (wasEnabled) {
        await unsubscribePush();
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          toast(t("pushPermissionDenied"), "error");
          setIsPushLoading(false);
          return;
        }
        await subscribePush();
      }
    } catch (err) {
      // subscribePush/unsubscribePush errors are not covered by hook onError
      toast(
        err instanceof OfflineError ? t("common:offlineError") : t("common:unknownError"),
        "error",
      );
      setIsPushLoading(false);
      return;
    }
    try {
      await updatePrefs.mutateAsync({ push_enabled: !wasEnabled });
      if (!wasEnabled) toast(t("pushEnabled"), "success");
    } catch (err) {
      // ブラウザ側の購読処理（成功済み）とDBのpush_enabledが分裂したままだと、
      // push_subscriptions行は存在するのにpush_enabledが更新前の値のままになり、
      // 通知が届かないサイレント障害になる (#1081)。ベストエフォートで購読状態を
      // 元に戻し、不整合を残さないようにする。
      try {
        if (wasEnabled) {
          await subscribePush();
        } else {
          await unsubscribePush();
        }
      } catch {
        // ロールバックにも失敗した場合は次回操作時の自己修復に委ねる
      }
      if (!(err instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
      // OfflineError is handled by useUpdateNotificationPreferences onError
    } finally {
      void devicePush.refetch();
      setIsPushLoading(false);
    }
  };

  const handleEmailToggle = async () => {
    try {
      await updatePrefs.mutateAsync({ email_enabled: !prefs?.email_enabled });
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleEmailAddressBlur = async (address: string) => {
    const trimmed = address.trim();
    if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setEmailAddressError(t("invalidEmailAddress"));
      setEmailAddressDraft(prefs?.email_address ?? "");
      toast(t("invalidEmailAddress"), "error");
      return;
    }
    setEmailAddressError("");
    if (trimmed === (prefs?.email_address ?? "")) return;
    try {
      await updatePrefs.mutateAsync({ email_address: trimmed || null });
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleThresholdBlur = async (val: string) => {
    const days = parseInt(val, 10);
    if (isNaN(days) || days < 0 || days > 30) {
      setThresholdDaysError(t("invalidThresholdDays"));
      setThresholdDaysDraft(String(prefs?.threshold_days ?? 3));
      toast(t("invalidThresholdDays"), "error");
      return;
    }
    setThresholdDaysError("");
    if (days === prefs?.threshold_days) return;
    try {
      await updatePrefs.mutateAsync({ threshold_days: days });
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleNotifyAtBlur = async (val: string) => {
    const hour = val ? parseInt(val.split(":")[0] ?? "", 10) : NaN;
    if (isNaN(hour) || hour < 0 || hour > 23) {
      setNotifyAtError(t("invalidNotifyAt"));
      setNotifyAtDraft(toHourOnly(prefs?.notify_at ?? "08:00"));
      toast(t("invalidNotifyAt"), "error");
      return;
    }
    setNotifyAtError("");
    // 配信は毎時0分実行のcronで時単位でしか判定されないため、
    // UIも時単位に丸めて実態と一致させる (#708)
    const normalized = `${hour.toString().padStart(2, "0")}:00`;
    setNotifyAtDraft(normalized);
    if (prefs && normalized === toHourOnly(prefs.notify_at)) return;
    try {
      await updatePrefs.mutateAsync({ notify_at: normalized });
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleWasteDigestToggle = async () => {
    try {
      await updatePrefs.mutateAsync({ waste_digest_enabled: !prefs?.waste_digest_enabled });
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleLowStockToggle = async () => {
    try {
      await updatePrefs.mutateAsync({ low_stock_enabled: !prefs?.low_stock_enabled });
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    }
  };

  const handleTimezoneChange = async (value: string) => {
    setTimezoneDraft(value);
    try {
      await updatePrefs.mutateAsync({ timezone: value });
    } catch (error) {
      if (!(error instanceof OfflineError)) {
        toast(t("common:unknownError"), "error");
      }
    } finally {
      // 保存済みの値の表示に戻す。失敗したら、選んだ値を残さない（#1599）。
      setTimezoneDraft(null);
    }
  };

  const timezones = useMemo(() => listAvailableTimezones(), []);

  return (
    <div className="space-y-6">
      {/* Push */}
      <div className="rounded-lg border p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-muted-foreground" />
            <span className="font-medium">{t("pushEnabled")}</span>
          </div>
          <Button
            variant={prefs?.push_enabled ? "default" : "outline"}
            size="sm"
            onClick={() => void handlePushToggle()}
            disabled={!isPushSupported || isPushLoading}
          >
            {prefs?.push_enabled ? t("common:enabled") : t("common:disabled")}
          </Button>
        </div>
        {!isPushSupported && (
          <p className="text-xs text-muted-foreground">{t("pushNotSupported")}</p>
        )}
        {isPushSupported && prefs?.push_enabled && devicePush.data === false && (
          <div className="space-y-2">
            <p className="text-xs text-destructive">{t("pushDeviceNotRegistered")}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleRegisterDevice()}
              disabled={isPushLoading}
            >
              {t("pushRegisterDevice")}
            </Button>
          </div>
        )}
      </div>

      {/* Email */}
      <div className="rounded-lg border p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-muted-foreground" />
            <span className="font-medium">{t("emailEnabled")}</span>
          </div>
          <Button
            variant={prefs?.email_enabled ? "default" : "outline"}
            size="sm"
            onClick={() => void handleEmailToggle()}
          >
            {prefs?.email_enabled ? t("common:enabled") : t("common:disabled")}
          </Button>
        </div>
        {prefs?.email_enabled && (
          <div className="space-y-2">
            <Label htmlFor="email_address">{t("emailAddress")}</Label>
            <Input
              id="email_address"
              type="email"
              value={emailAddressDraft}
              onChange={(e) => setEmailAddressDraft(e.target.value)}
              placeholder="you@example.com"
              onBlur={(e) => void handleEmailAddressBlur(e.target.value)}
              aria-invalid={!!emailAddressError}
              aria-describedby={emailAddressError ? "email-address-error" : undefined}
            />
            {emailAddressError && (
              <p id="email-address-error" className="text-xs text-destructive">
                {emailAddressError}
              </p>
            )}
            {!emailAddressError && !prefs.email_address && (
              <p className="text-xs text-destructive">{t("emailAddressMissingWarning")}</p>
            )}
          </div>
        )}
      </div>

      {/* Test send — shown once at least one channel is enabled, so an
          email-only user (no push subscription) can also verify delivery (#1063) */}
      {(prefs?.push_enabled || prefs?.email_enabled) && (
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => testNotification.mutate()}
          disabled={testNotification.isPending}
        >
          {testNotification.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          {t("sendTestNotification")}
        </Button>
      )}

      {/* Threshold & time */}
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="threshold_days">{t("thresholdDays")}</Label>
          <div className="flex items-center gap-2">
            <Input
              id="threshold_days"
              type="number"
              min={0}
              max={30}
              value={thresholdDaysDraft}
              onChange={(e) => setThresholdDaysDraft(e.target.value)}
              className="w-20"
              onBlur={(e) => void handleThresholdBlur(e.target.value)}
              aria-invalid={!!thresholdDaysError}
              aria-describedby={thresholdDaysError ? "threshold-days-error" : undefined}
            />
            <span className="text-sm text-muted-foreground">{t("daysBefore")}</span>
          </div>
          {thresholdDaysError && (
            <p id="threshold-days-error" className="text-xs text-destructive">
              {thresholdDaysError}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="notify_at">{t("notifyAt")}</Label>
          <Input
            id="notify_at"
            type="time"
            step={3600}
            value={notifyAtDraft}
            onChange={(e) => setNotifyAtDraft(e.target.value)}
            onBlur={(e) => void handleNotifyAtBlur(e.target.value)}
            aria-invalid={!!notifyAtError}
            aria-describedby={notifyAtError ? "notify-at-error" : "notify-at-help"}
          />
          {notifyAtError ? (
            <p id="notify-at-error" className="text-xs text-destructive">
              {notifyAtError}
            </p>
          ) : (
            <p id="notify-at-help" className="text-xs text-muted-foreground">
              {t("notifyAtHelp")}
            </p>
          )}
        </div>
        <div className="col-span-2 space-y-2">
          <Label htmlFor="timezone">{t("timezone")}</Label>
          <Select
            id="timezone"
            value={timezoneDraft ?? prefs?.timezone ?? "Asia/Tokyo"}
            disabled={timezoneDraft !== null}
            onChange={(e) => void handleTimezoneChange(e.target.value)}
          >
            {timezones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </Select>
          <p className="text-xs text-muted-foreground">{t("timezoneHelp")}</p>
        </div>
      </div>

      {/* Weekly waste digest (#925) */}
      <div className="rounded-lg border p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Recycle className="h-4 w-4 text-muted-foreground" />
            <span className="font-medium">{t("wasteDigestEnabled")}</span>
          </div>
          <Button
            variant={prefs?.waste_digest_enabled ? "default" : "outline"}
            size="sm"
            onClick={() => void handleWasteDigestToggle()}
          >
            {prefs?.waste_digest_enabled ? t("common:enabled") : t("common:disabled")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("wasteDigestHelp")}</p>
      </div>

      {/* Daily goods low stock alerts (#1055) */}
      <div className="rounded-lg border p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-muted-foreground" />
            <span className="font-medium">{t("lowStockEnabled")}</span>
          </div>
          <Button
            variant={prefs?.low_stock_enabled ? "default" : "outline"}
            size="sm"
            onClick={() => void handleLowStockToggle()}
          >
            {prefs?.low_stock_enabled ? t("common:enabled") : t("common:disabled")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("lowStockHelp")}</p>
      </div>

      <div className="rounded-lg border p-4 space-y-4">
        <div className="flex items-center justify-between">
          <span className="font-medium">{t("warrantyEnabled")}</span>
          <Button
            aria-label={`${(prefs?.warranty_enabled ?? true) ? t("common:enabled") : t("common:disabled")} ${t("warrantyEnabled")}`}
            aria-pressed={prefs?.warranty_enabled ?? true}
            disabled={updatePrefs.isPending}
            variant={(prefs?.warranty_enabled ?? true) ? "default" : "outline"}
            size="sm"
            onClick={() =>
              void updatePrefs
                .mutateAsync({ warranty_enabled: !(prefs?.warranty_enabled ?? true) })
                .catch(() => undefined)
            }
          >
            {(prefs?.warranty_enabled ?? true) ? t("common:enabled") : t("common:disabled")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("warrantyHelp")}</p>
      </div>

      <NotificationFailureHistory
        failures={failures.data ?? []}
        isLoading={failures.isPending}
        hasError={failures.isError}
        onRetry={() => void failures.refetch()}
      />
    </div>
  );
};
