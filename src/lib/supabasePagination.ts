// #622: Supabase/PostgREST caps a single response at `db-max-rows` (default
// 1000, see supabase/config.toml's `api.max_rows`). Any hook that reads a
// table in full for aggregation (consumption logs, items, lot values) must
// page through results instead of relying on a single unbounded select,
// or it silently truncates once a user's data exceeds that row count.
export const SUPABASE_MAX_ROWS = 1000;

/**
 * Repeatedly calls `fetchPage(from, to)` with `.range()`-style offsets until a
 * page comes back shorter than `pageSize`, accumulating every row. The
 * underlying query must apply a stable, deterministic order (including a
 * tiebreaker on ties) or rows can be skipped/duplicated across pages.
 */
export const fetchAllPages = async <T>(
  fetchPage: (from: number, to: number) => Promise<T[]>,
  pageSize: number = SUPABASE_MAX_ROWS,
): Promise<T[]> => {
  const results: T[] = [];
  let from = 0;
  for (;;) {
    const page = await fetchPage(from, from + pageSize - 1);
    results.push(...page);
    if (page.length < pageSize) break;
    from += pageSize;
  }
  return results;
};

/** #1314: `.in("id", ids)` は URL クエリになるため、大量 ID を 1 リクエストに載せると
 *  URL 長の上限を超える。1 リクエストあたりの ID 数の上限。 */
export const MAX_IN_FILTER_IDS = 100;

/** 配列を `size` 件ずつに分割する。`size` が 1 未満の場合は 1 として扱う。 */
export const chunkArray = <T>(items: readonly T[], size: number = MAX_IN_FILTER_IDS): T[][] => {
  const step = Math.max(1, Math.floor(size));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    chunks.push(items.slice(i, i + step));
  }
  return chunks;
};
