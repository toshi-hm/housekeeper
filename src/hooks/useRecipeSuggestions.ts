import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/lib/supabase";

export interface RecipeSuggestion {
  id: string;
  title: string;
  url: string;
  imageUrl: string | null;
}

interface RecipeSuggestResponse {
  recipes: RecipeSuggestion[];
  reason?: "missing_api_key" | "missing_access_key" | "error";
}

// External recipe results don't need to be fresh — the same expiring items
// yield the same suggestions all day, and the external API budget is best
// kept small. Cache long (#461).
const STALE_TIME_MS = 6 * 60 * 60_000;
const GC_TIME_MS = 24 * 60 * 60_000;

const fetchRecipeSuggestions = async (itemNames: string[]): Promise<RecipeSuggestion[]> => {
  if (itemNames.length === 0) return [];

  const { data, error } = await supabase.functions.invoke<RecipeSuggestResponse>("recipe-suggest", {
    body: { itemNames },
  });
  // Throw so the failure is retried and never cached as "no suggestions" for
  // STALE_TIME_MS (#1568). Callers default `data` to `[]`, so the section stays
  // hidden without an error toast. A missing API key is not a failure: it
  // resolves to an empty list.
  if (error) throw error;
  if (data?.reason === "error") throw new Error("recipe-suggest failed");
  return data?.recipes ?? [];
};

/** Suggests recipes for the given (already deduped/capped) expiring item
 *  names. `data` is undefined while disabled/loading/failed; callers default
 *  it to `[]` and render nothing. */
export const useRecipeSuggestions = (itemNames: string[]) => {
  const key = [...new Set(itemNames)].sort();
  return useQuery({
    queryKey: ["recipe-suggestions", key],
    queryFn: () => fetchRecipeSuggestions(key),
    enabled: key.length > 0,
    staleTime: STALE_TIME_MS,
    gcTime: GC_TIME_MS,
    retry: 1,
  });
};
