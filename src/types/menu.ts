import type { z } from "zod";

import {
  type MenuImportPayload,
  menuImportPayloadSchema,
} from "../../supabase/functions/_shared/menu-import-schema";

export { type MenuImportPayload, menuImportPayloadSchema };

/**
 * AI エージェント献立（献立タブ）の型とバリデーション。
 * docs/specs/features/agent-menu.md §3.1 / §4.3。
 *
 * 取り込みスキーマは supabase/functions/_shared/menu-import-schema.ts で共有する。
 */

export type MealSlot = "breakfast" | "lunch" | "dinner";
export const MEAL_SLOTS = ["breakfast", "lunch", "dinner"] as const satisfies readonly MealSlot[];

export interface MenuIngredient {
  id: string;
  recipe_id: string;
  position: number;
  name: string;
  quantity: number | null;
  unit: string | null;
  item_id: string | null;
  /** item_id のアイテム単位（items.content_unit）で、「作った」ときに減らす量 */
  consume_amount: number | null;
}

export interface MenuRecipe {
  id: string;
  planned_date: string;
  meal_slot: MealSlot;
  position: number;
  name: string;
  description: string | null;
  servings: number | null;
  steps: string[];
  source: string | null;
  cooked_at: string | null;
  /** Storage バケット `menu-images` のオブジェクトキー（`<household_id>/<recipe_id>/<uuid>.<ext>`） */
  image_path: string | null;
  ingredients: MenuIngredient[];
}

export type MenuDay = Record<MealSlot, MenuRecipe[]>;

export const createEmptyMenuDay = (): MenuDay => ({ breakfast: [], lunch: [], dinner: [] });

export interface AgentApiToken {
  id: string;
  name: string;
  /** 表示用の先頭 8 文字（例: hkp_AbCd） */
  token_prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

/** `create_agent_api_token` の戻り値。平文 `token` はここでしか取得できない。 */
export interface CreatedAgentApiToken {
  id: string;
  token: string;
  token_prefix: string;
}

export interface MenuImportResult {
  days: number;
  recipes: number;
  linked: number;
}

export interface MenuImportIssue {
  /** 例: `days[0].meals.dinner[1].name` */
  path: string;
  message: string;
}

/** Zod の path 配列を `days[0].meals.dinner[1].name` 形式にする。 */
export const formatMenuIssuePath = (path: readonly PropertyKey[]): string =>
  path.reduce<string>((acc, segment) => {
    if (typeof segment === "number") return `${acc}[${segment}]`;
    const key = String(segment);
    return acc === "" ? key : `${acc}.${key}`;
  }, "");

const toMenuImportIssues = (error: z.ZodError): MenuImportIssue[] =>
  error.issues.map((issue) => ({
    path: formatMenuIssuePath(issue.path),
    message: issue.message,
  }));

export type MenuImportParseResult =
  { success: true; data: MenuImportPayload } | { success: false; issues: MenuImportIssue[] };

/** 取り込み画面用: JSON 文字列を解析して検証する。JSON として不正なら path は空文字。 */
export const parseMenuImportJson = (text: string): MenuImportParseResult => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return {
      success: false,
      issues: [{ path: "", message: error instanceof Error ? error.message : "Invalid JSON" }],
    };
  }
  const parsed = menuImportPayloadSchema.safeParse(raw);
  if (!parsed.success) return { success: false, issues: toMenuImportIssues(parsed.error) };
  return { success: true, data: parsed.data };
};
