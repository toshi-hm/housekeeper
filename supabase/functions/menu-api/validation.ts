import {
  MENU_IMPORT_LIMITS,
  type MenuImportPayload,
  menuImportPayloadSchema,
} from "../_shared/menu-import-schema.ts";

export { type MenuImportPayload, menuImportPayloadSchema };

/**
 * menu-api の入力検証（docs/specs/features/agent-menu.md §3.1）。
 * 取り込みスキーマは ../_shared/menu-import-schema.ts でアプリと共有する。
 */

export const MEAL_SLOTS = ["breakfast", "lunch", "dinner"] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export const MAX_RANGE_DAYS = MENU_IMPORT_LIMITS.maxDays;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** パスのレシピ id 用（DB の uuid 列にそのまま渡せる形か） */
export const isUuid = (value: string): boolean => UUID_PATTERN.test(value);

export interface ValidationIssue {
  path: string;
  message: string;
}

export const formatIssuePath = (path: readonly PropertyKey[]): string =>
  path.reduce<string>((acc, segment) => {
    if (typeof segment === "number") return `${acc}[${segment}]`;
    const key = String(segment);
    return acc === "" ? key : `${acc}.${key}`;
  }, "");

export type ParseResult<T> = { ok: true; value: T } | { ok: false; issues: ValidationIssue[] };

export const parseMenuImportPayload = (raw: unknown): ParseResult<MenuImportPayload> => {
  const parsed = menuImportPayloadSchema.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => ({
      path: formatIssuePath(issue.path),
      message: issue.message,
    })),
  };
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD で、実在する日付か。 */
export const isValidDate = (value: string | null): value is string => {
  if (value === null || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const daysBetween = (from: string, to: string): number =>
  Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000,
  );

export interface DateRange {
  from: string;
  to: string;
}

/** GET /menus の from / to（両端含む、最大 31 日）。 */
export const parseDateRange = (params: URLSearchParams): ParseResult<DateRange> => {
  const from = params.get("from");
  const to = params.get("to");
  const issues: ValidationIssue[] = [];
  if (!isValidDate(from)) issues.push({ path: "from", message: "from must be YYYY-MM-DD" });
  if (!isValidDate(to)) issues.push({ path: "to", message: "to must be YYYY-MM-DD" });
  if (issues.length > 0 || !isValidDate(from) || !isValidDate(to)) return { ok: false, issues };

  const span = daysBetween(from, to);
  if (span < 0) return { ok: false, issues: [{ path: "to", message: "to must be >= from" }] };
  if (span + 1 > MAX_RANGE_DAYS) {
    return {
      ok: false,
      issues: [{ path: "to", message: `range must be at most ${MAX_RANGE_DAYS} days` }],
    };
  }
  return { ok: true, value: { from, to } };
};

export interface DeleteTarget {
  date: string;
  slot: MealSlot | null;
}

const isMealSlot = (value: string): value is MealSlot =>
  (MEAL_SLOTS as readonly string[]).includes(value);

/** DELETE /menus の date（必須）と slot（任意）。 */
export const parseDeleteTarget = (params: URLSearchParams): ParseResult<DeleteTarget> => {
  const date = params.get("date");
  const slot = params.get("slot");
  const issues: ValidationIssue[] = [];
  if (!isValidDate(date)) issues.push({ path: "date", message: "date must be YYYY-MM-DD" });
  if (slot !== null && !isMealSlot(slot)) {
    issues.push({ path: "slot", message: "slot must be breakfast, lunch or dinner" });
  }
  if (issues.length > 0 || !isValidDate(date)) return { ok: false, issues };
  return { ok: true, value: { date, slot: slot !== null && isMealSlot(slot) ? slot : null } };
};
