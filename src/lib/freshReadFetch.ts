/** 書き込みの後、この時間は読み取りに Service Worker の古いキャッシュを使わない（#1460） */
export const FRESH_READ_WINDOW_MS = 30_000;

const REST_PATH = "/rest/v1/";

interface FreshReadFetchOptions {
  /** 更新処理（mutation）の実行中か */
  isUpdating: () => boolean;
  fetchFn?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  now?: () => number;
}

/**
 * 更新処理の中の読み取りに `cache: "no-store"` を付ける fetch（#1460）。
 *
 * Service Worker（`src/sw.ts`）は、電波が弱いと PostgREST の GET に古いキャッシュを返す。
 * 表示だけならよいが、更新処理がその値から在庫数を計算して保存すると、誤った値が残る。
 * `no-store` の GET には、`src/sw.ts` がキャッシュを返さない（届かなければ通信エラーになる）。
 *
 * 対象は、mutation の実行中と、REST への書き込みから `FRESH_READ_WINDOW_MS` の間。後者は、
 * useMutation を使わない更新処理（カレンダーの消費、取り消しなど）のためにある。
 */
export const createFreshReadFetch = ({
  isUpdating,
  fetchFn = (input, init) => fetch(input, init),
  now = Date.now,
}: FreshReadFetchOptions) => {
  let lastWriteAt = -Infinity;

  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : null;
    const url = request?.url ?? String(input);
    if (!url.includes(REST_PATH)) return fetchFn(input, init);

    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      lastWriteAt = now();
      return fetchFn(input, init);
    }
    if (!isUpdating() && now() - lastWriteAt >= FRESH_READ_WINDOW_MS) return fetchFn(input, init);
    return fetchFn(input, { ...init, cache: "no-store" });
  };
};
