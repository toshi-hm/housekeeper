import type { AlexaResponse } from "../types.ts";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import {
  buildAskResponse,
  buildErrorResponse,
  buildTellResponse,
  buildTimeoutResponse,
} from "../response.ts";
import { fetchItemsByLocation } from "../inventory.ts";
import { buildListByLocationPrompt, queryGemini } from "../gemini.ts";

export const handleListByLocation = async (
  location: string,
  supabase: SupabaseClient,
): Promise<AlexaResponse> => {
  if (!location) {
    return buildAskResponse(
      "どこの在庫を確認しますか？場所を教えてください。",
      "確認したい場所を教えてください。",
      {},
    );
  }

  const result = await fetchItemsByLocation(supabase, location);
  if (!result) return buildErrorResponse("在庫情報の取得に失敗しました。");
  const { locationNames, items } = result;

  if (locationNames.length === 0) {
    return buildTellResponse(`${location}という保管場所は見つかりませんでした。`);
  }

  if (items.length === 0) {
    return buildTellResponse(`${location}には在庫がありません。`);
  }

  const geminiResult = await queryGemini(buildListByLocationPrompt(locationNames), items);
  if (geminiResult.kind === "timeout") return buildTimeoutResponse();
  if (geminiResult.kind === "error") return buildErrorResponse();

  return buildTellResponse(geminiResult.data.speech);
};
