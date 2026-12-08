/**
 * 献立画面（/menu）の日付計算・数量表示。日付は JST の暦日 `YYYY-MM-DD` 文字列で扱う
 * （docs/specs/features/agent-menu.md §3.3）。DOM・React に依存しない純粋関数。
 */

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const JST_DATE_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** JST での今日（`YYYY-MM-DD`）。端末のタイムゾーンに依存しない。 */
export const todayJst = (now: Date = new Date()): string => JST_DATE_FORMAT.format(now);

/** 実在する暦日の `YYYY-MM-DD` か（2026-02-30 のような日付は false）。 */
export const isValidDateKey = (value: string): boolean => {
  if (!DATE_KEY_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

/** `YYYY-MM-DD` に日数を足す（負数で前日方向）。 */
export const addDaysToKey = (dateKey: string, days: number): string => {
  const [y, m, d] = dateKey.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
};

/** 表示用の短い日付（ja: `12/8 (火)` / en: `Tue, Dec 8`）。 */
export const formatMenuDate = (dateKey: string, locale: string): string => {
  const [y, m, d] = dateKey.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (locale.startsWith("ja")) {
    const weekday = new Intl.DateTimeFormat("ja-JP", { weekday: "short", timeZone: "UTC" }).format(
      date,
    );
    return `${m}/${d} (${weekday})`;
  }
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
};

/** 表示用の日時（作った日時など）。JST で `M/D HH:mm`。 */
export const formatMenuDateTime = (iso: string, locale: string): string =>
  new Intl.DateTimeFormat(locale.startsWith("ja") ? "ja-JP" : locale, {
    timeZone: "Asia/Tokyo",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

/** 量の表示（整数はそのまま、小数は 2 桁まで・末尾の 0 を落とす）。 */
export const formatMenuAmount = (value: number): string =>
  Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
