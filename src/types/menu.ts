import { z } from "zod";

/**
 * AI エージェント献立（献立タブ）の型とバリデーション。
 * docs/specs/features/agent-menu.md §3.1 / §4.3。
 *
 * `menuImportPayloadSchema` は Edge Function `menu-api`（supabase/functions/menu-api/validation.ts）
 * に同じ内容を複製している。変更するときは両方を揃えること。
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

const MENU_IMPORT_LIMITS = {
  maxDays: 31,
  recipeName: 200,
  description: 2000,
  ingredients: 50,
  ingredientName: 100,
  unit: 20,
  steps: 30,
  step: 1000,
  source: 50,
} as const;

// numeric(12,2) / numeric(6,2) に収まる範囲。0.01 未満は丸めると 0 になり check 制約に反する。
const AMOUNT_MIN = 0.01;
const AMOUNT_MAX = 9999999999.99;
const SERVINGS_MAX = 9999.99;

const menuIngredientInputSchema = z.object({
  name: z.string().trim().min(1).max(MENU_IMPORT_LIMITS.ingredientName),
  quantity: z.number().min(AMOUNT_MIN).max(AMOUNT_MAX).nullish(),
  unit: z.string().trim().max(MENU_IMPORT_LIMITS.unit).nullish(),
  item_id: z.guid().nullish(),
  consume_amount: z.number().min(AMOUNT_MIN).max(AMOUNT_MAX).nullish(),
});

const menuRecipeInputSchema = z.object({
  name: z.string().trim().min(1).max(MENU_IMPORT_LIMITS.recipeName),
  description: z.string().max(MENU_IMPORT_LIMITS.description).nullish(),
  servings: z.number().min(AMOUNT_MIN).max(SERVINGS_MAX).nullish(),
  ingredients: z.array(menuIngredientInputSchema).max(MENU_IMPORT_LIMITS.ingredients).nullish(),
  steps: z.array(z.string().max(MENU_IMPORT_LIMITS.step)).max(MENU_IMPORT_LIMITS.steps).nullish(),
});

const menuRecipeListSchema = z.array(menuRecipeInputSchema);

const menuDayInputSchema = z.object({
  date: z.iso.date(),
  // 書いた枠だけ置き換える。未知の枠名はエラー。
  meals: z.strictObject({
    breakfast: menuRecipeListSchema.optional(),
    lunch: menuRecipeListSchema.optional(),
    dinner: menuRecipeListSchema.optional(),
  }),
});

export const menuImportPayloadSchema = z
  .object({
    days: z.array(menuDayInputSchema).min(1).max(MENU_IMPORT_LIMITS.maxDays),
    source: z.string().trim().max(MENU_IMPORT_LIMITS.source).nullish(),
  })
  .superRefine((payload, ctx) => {
    const seen = new Set<string>();
    payload.days.forEach((day, index) => {
      if (seen.has(day.date)) {
        ctx.addIssue({
          code: "custom",
          path: ["days", index, "date"],
          message: `duplicate date: ${day.date}`,
        });
      }
      seen.add(day.date);
    });
  });

export type MenuImportPayload = z.infer<typeof menuImportPayloadSchema>;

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
  | { success: true; data: MenuImportPayload }
  | { success: false; issues: MenuImportIssue[] };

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
