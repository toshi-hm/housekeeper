// send-expiry-notifications/date.ts と同一のタイムゾーン解決パターン（#660）。
// 各 Edge Function は個別にデプロイされるため、_shared/ 以外の他関数ディレクトリを
// 直接importできず（このリポジトリの既存の慣習どおり）、複製する。

/** 不正な/未知のタイムゾーン文字列であれば既定の Asia/Tokyo にフォールバックする。 */
const safeTimezone = (timezone: string): string => {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return timezone;
  } catch {
    return "Asia/Tokyo";
  }
};

const WEEKDAY_INDEX: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** 指定タイムゾーンでの現在の暦（曜日・時・日付）。 */
export interface ZonedNow {
  /** 0=日曜 .. 6=土曜 */
  weekday: number;
  /** 0-23 */
  hour: number;
  /** その地域の暦日の 0 時を UTC として表した Date（週の区切り計算用、#1378） */
  localDate: Date;
}

/** 指定タイムゾーンでの現在の曜日・時・暦日を返す（#1378）。 */
export const zonedNow = (timezone: string, now: Date = new Date(Date.now())): ZonedNow => {
  const tz = safeTimezone(timezone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    weekday: WEEKDAY_INDEX[get("weekday")] ?? 0,
    hour: Number(get("hour")) % 24,
    localDate: new Date(
      Date.UTC(Number(get("year")), Number(get("month")) - 1, Number(get("day"))),
    ),
  };
};

/** `instant` の時点での、そのタイムゾーンの UTC からのずれ（ミリ秒、東が正）。 */
const timezoneOffsetMs = (tz: string, instant: Date): number => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  const wallClockAsUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  return wallClockAsUtc - Math.floor(instant.getTime() / 1000) * 1000;
};

/**
 * 「その地域の暦日の 0 時を UTC として表した Date」（`ZonedNow.localDate` と同じ表現）を、
 * そのタイムゾーンで実際に 0 時になる UTC の時刻に変換する（#1396）。
 * 週の境界を利用者の「月曜 0 時」にするために使う。夏時間の切り替え日にも対応するため、
 * ずれは変換後の時刻で取り直す。
 */
export const localMidnightToInstant = (timezone: string, localDate: Date): Date => {
  const tz = safeTimezone(timezone);
  const firstGuess = localDate.getTime() - timezoneOffsetMs(tz, localDate);
  return new Date(localDate.getTime() - timezoneOffsetMs(tz, new Date(firstGuess)));
};

/** 指定タイムゾーンでの現在の「時」(0-23)を返す（#660）。 */
export const zonedNowHour = (timezone: string, now: Date = new Date(Date.now())): number =>
  zonedNow(timezone, now).hour;

const MONDAY = 1;
const DEFAULT_NOTIFY_HOUR = 8;

/** notify_at（"HH:MM"）の「時」。未設定・不正値は既定の 8 時。 */
export const notifyHourOf = (notifyAt: string | null): number => {
  if (!notifyAt) return DEFAULT_NOTIFY_HOUR;
  const hour = Number.parseInt(notifyAt.split(":")[0] ?? "", 10);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_NOTIFY_HOUR;
};

/**
 * 定期実行で、この利用者に今ダイジェストを送る時刻か（#1378）。
 * 利用者のタイムゾーンで「月曜」かつ「notify_at の時」のときだけ true。
 * pg_cron は UTC で動くため、曜日の判定も関数側で利用者のタイムゾーンに合わせる。
 */
export const isWasteDigestDue = (zoned: ZonedNow, notifyAt: string | null): boolean =>
  zoned.weekday === MONDAY && zoned.hour === notifyHourOf(notifyAt);
