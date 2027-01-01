const MS_PER_DAY = 86_400_000;

// Today in Japan (the app's only supported timezone) as YYYY-MM-DD, so expiry
// countdowns line up with what the UI shows regardless of the server's TZ.
export const todayInJapan = (now = new Date()): string =>
  new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);

// Whole days from `today` (YYYY-MM-DD) until `expiry` (YYYY-MM-DD); negative
// when already past. Both are parsed as UTC midnight so DST can't skew it.
export const daysUntil = (expiry: string, today: string): number =>
  Math.round((Date.parse(expiry) - Date.parse(today)) / MS_PER_DAY);
