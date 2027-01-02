import type {
  GeminiMatchResult,
  GeminiRequest,
  GeminiResponse,
  GeminiResult,
  InventoryItem,
  RecentlyConsumedItem,
} from "./types.ts";
import { todayInJapan } from "../_shared/today.ts";
import { formatTotalRemaining } from "./inventory.ts";

const CONFIDENCE_VALUES = new Set(["exact", "fuzzy", "none"]);
const STOCK_STATUS_VALUES = new Set(["in_stock", "out_of_stock", "not_found", "recently_consumed"]);

const isValidMatchedItem = (item: unknown): boolean => {
  if (!item || typeof item !== "object") return false;
  const it = item as Record<string, unknown>;
  if (typeof it.id !== "string" || typeof it.name !== "string") return false;
  // units/content_amount/content_unit are only present for in_stock/out_of_stock items;
  // recently_consumed items may omit them, so allow null/undefined.
  const hasUnits = it.units === null || it.units === undefined || typeof it.units === "number";
  const hasAmount =
    it.content_amount === null ||
    it.content_amount === undefined ||
    typeof it.content_amount === "number";
  const hasUnit =
    it.content_unit === null ||
    it.content_unit === undefined ||
    typeof it.content_unit === "string";
  return hasUnits && hasAmount && hasUnit;
};

const isValidGeminiResult = (data: unknown): data is GeminiMatchResult => {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;
  return (
    Array.isArray(d.matchedItems) &&
    d.matchedItems.every(isValidMatchedItem) &&
    typeof d.speech === "string" &&
    CONFIDENCE_VALUES.has(d.confidence as string) &&
    STOCK_STATUS_VALUES.has(d.stockStatus as string)
  );
};

/**
 * Gemini may leave out or miscopy every field but the id, so in-stock and out-of-stock matches are
 * replaced by the rows we fetched. An id we did not send is made up and dropped.
 */
export const groundMatchedItems = (
  result: GeminiMatchResult,
  items: InventoryItem[],
): GeminiMatchResult => {
  if (result.stockStatus !== "in_stock" && result.stockStatus !== "out_of_stock") return result;
  const byId = new Map(items.map((item) => [item.id, item]));
  return {
    ...result,
    matchedItems: result.matchedItems.flatMap((match) => {
      const item = byId.get(match.id);
      return item ? [item] : [];
    }),
  };
};

const GEMINI_MODEL = "gemini-2.5-flash";
// 7s leaves ~1s buffer before Alexa's 8s hard limit for network overhead
const GEMINI_TIMEOUT_MS = 7000;

const SYSTEM_PROMPT = `あなたは家庭の在庫管理アシスタントです。
ユーザーの問いかけに対して、以下の在庫リストおよび最近使い切りリストから最適なアイテムを見つけ、
簡潔な日本語で回答を生成してください。

ルール:
- アイテムが在庫リストに見つかり total_remaining が「0{単位}」でない場合: stockStatus = "in_stock"
- アイテムが在庫リストに見つかったが total_remaining が「0{単位}」の場合: stockStatus = "out_of_stock", speech に「〇〇は在庫切れです」
- アイテムが在庫リストにないが「最近使い切りリスト」に見つかった場合: stockStatus = "recently_consumed", speech に「過去に〇〇がありましたが、{last_consumed_at を「M月D日」形式}にすべて使い切りました」
- アイテムが在庫リストにも最近使い切りリストにも見つからない場合: stockStatus = "not_found", speech に「現在、〇〇は自宅にありません」
- 商品名の一致は部分一致・類似語も許容すること（例:「牛乳」は「低脂肪牛乳」「雪印牛乳」にもマッチする）
- 複数ヒット(3件以下): すべて列挙して読み上げる
- 複数ヒット(4件以上): 「〇〇など△件あります」と要約する
- 類似品がある場合(confidence="fuzzy"): そのまま回答する
- 必ず指定のJSONスキーマで返すこと。それ以外のテキストは含めないこと。`;

export const buildInventoryContext = (
  items: InventoryItem[],
  recentlyConsumed: RecentlyConsumedItem[],
): string => {
  const inventoryList = items.map((item) => ({
    id: item.id,
    name: item.name,
    category: item.categories?.name ?? null,
    storage_location: item.storage_locations?.name ?? null,
    units: item.units,
    content_amount: item.content_amount,
    content_unit: item.content_unit,
    opened_remaining: item.opened_remaining,
    expiry_date: item.expiry_date,
    total_remaining: formatTotalRemaining(item),
  }));
  const consumedList = recentlyConsumed.map((c) => ({
    item_id: c.item_id,
    item_name: c.item_name,
    // UTC のまま渡すと、日本時間の 0〜9 時の記録が前日として読まれる。
    last_consumed_at: todayInJapan(new Date(c.last_consumed_at)),
  }));
  return JSON.stringify({ inventory: inventoryList, recently_consumed: consumedList });
};

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    matchedItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          units: { type: "number" },
          content_amount: { type: "number" },
          content_unit: { type: "string" },
          opened_remaining: { type: "number", nullable: true },
          expiry_date: { type: "string", nullable: true },
          category: { type: "string", nullable: true },
          storage_location: { type: "string", nullable: true },
        },
        required: ["id", "name"],
      },
    },
    speech: { type: "string" },
    confidence: { type: "string", enum: ["exact", "fuzzy", "none"] },
    stockStatus: {
      type: "string",
      enum: ["in_stock", "out_of_stock", "not_found", "recently_consumed"],
    },
  },
  required: ["matchedItems", "speech", "confidence", "stockStatus"],
};

export const queryGemini = async (
  userMessage: string,
  items: InventoryItem[],
  recentlyConsumed: RecentlyConsumedItem[] = [],
): Promise<GeminiResult> => {
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    console.error("[gemini] GEMINI_API_KEY is not configured");
    return { kind: "error" };
  }

  const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
  const inventoryContext = buildInventoryContext(items, recentlyConsumed);

  const body: GeminiRequest = {
    systemInstruction: {
      parts: [
        {
          text: `${SYSTEM_PROMPT}\n\n在庫データ(inventory=現在の在庫, recently_consumed=過去2か月以内に使い切ったアイテム):\n${inventoryContext}`,
        },
      ],
    },
    contents: [
      {
        role: "user",
        parts: [{ text: userMessage }],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
      temperature: 0.1,
      thinkingConfig: { thinkingBudget: 1024 },
    },
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(geminiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") {
      console.error("[gemini] Timeout after", GEMINI_TIMEOUT_MS, "ms");
      return { kind: "timeout" };
    }
    console.error("[gemini] Fetch error:", e);
    return { kind: "error" };
  } finally {
    clearTimeout(timeoutId);
  }

  try {
    if (!res.ok) {
      const errText = await res.text();
      console.error("[gemini] API error:", res.status, errText);
      return { kind: "error" };
    }

    const json = (await res.json()) as GeminiResponse;
    // With thinking enabled, parts[0] may be the thought (thought:true); find the actual response
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const text = parts.find((p) => !(p as Record<string, unknown>).thought)?.text;
    if (!text) {
      console.error("[gemini] Empty response from Gemini");
      return { kind: "error" };
    }

    const parsed: unknown = JSON.parse(text);
    if (!isValidGeminiResult(parsed)) {
      console.error("[gemini] Response schema mismatch:", JSON.stringify(parsed).slice(0, 200));
      return { kind: "error" };
    }
    console.log("[gemini] Success:", GEMINI_MODEL, "stockStatus:", parsed.stockStatus);
    return { kind: "ok", data: groundMatchedItems(parsed, items) };
  } catch (err) {
    console.error("[gemini] Response parse error:", err);
    return { kind: "error" };
  }
};

// Intent-specific prompt builders
export const buildCheckInventoryPrompt = (query: string): string =>
  `「${query}」に関連する在庫アイテムを見つけて、在庫数を教えてください。`;

export const buildCheckExpiryPrompt = (query: string): string =>
  `「${query}」に関連する在庫アイテムを見つけて、賞味期限を教えてください。expiry_dateフィールドを使用してください。`;

export const buildListByLocationPrompt = (locationNames: string[]): string =>
  `保管場所「${locationNames.join("」「")}」にあるすべてのアイテムを列挙してください。storage_locationフィールドで絞り込んでください。`;

export const buildCheckLocationPrompt = (query: string): string =>
  `「${query}」に関連する在庫アイテムを見つけて、保管場所を教えてください。storage_locationフィールドを使用してください。`;

export const buildCheckRemainingPrompt = (query: string): string =>
  `「${query}」に関連する在庫アイテムを見つけて、残量を教えてください。total_remainingフィールドを使用してください。`;

export const buildAddToShoppingListPrompt = (query: string): string =>
  `「${query}」に最も近い在庫アイテムを見つけてください。在庫確認のために使用します。`;
