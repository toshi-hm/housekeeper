import type { PurchaseInput, UpsertShoppingItemInput } from "@/types/shopping";

/** localStorageに保持するキューのキー。 */
const STORAGE_KEY = "shopping.offlineActionQueue";

interface OfflineQueuedPurchaseAction {
  id: string;
  kind: "purchase";
  payload: PurchaseInput;
  queuedAt: string;
  /** null is retained for legacy queue records and must block replay. */
  householdId: string | null;
}

interface OfflineQueuedAddAlertAction {
  id: string;
  kind: "add-alert";
  payload: UpsertShoppingItemInput;
  queuedAt: string;
  /** null is retained for legacy queue records and must block replay. */
  householdId: string | null;
}

export type OfflineQueuedAction = OfflineQueuedPurchaseAction | OfflineQueuedAddAlertAction;

/** `enqueueOfflineAction` に渡す、id/queuedAt採番前の入力。 */
export type OfflineActionInput =
  | { kind: "purchase"; payload: PurchaseInput }
  | { kind: "add-alert"; payload: UpsertShoppingItemInput };

const isOfflineQueuedAction = (value: unknown): value is OfflineQueuedAction => {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    (v.kind === "purchase" || v.kind === "add-alert") &&
    typeof v.queuedAt === "string" &&
    (typeof v.householdId === "string" || v.householdId === null || v.householdId === undefined) &&
    typeof v.payload === "object" &&
    v.payload !== null
  );
};

/**
 * #981: 買い物中モードの「購入確定」「アラートから買い物リストへ追加」の2アクションに
 * 限定したオフラインキューの永続化層。`useCartCheckOff.ts`（#983）と同様、読み込み側は
 * 壊れた/想定外の値に対して静かに安全なデフォルト（空配列）へフォールバックする。
 * React hookから独立した純粋関数として切り出し、単体テストしやすくしている。
 */
export const readOfflineActionQueue = (): OfflineQueuedAction[] => {
  if (typeof window === "undefined") return [];
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isOfflineQueuedAction).map((action) => ({
      ...action,
      householdId: action.householdId ?? null,
    }));
  } catch {
    return [];
  }
};

/** 直前の書き込みに失敗したか。失敗中は localStorage が画面の内容より古い。 */
let isStorageStale = false;

/** 画面を離れた後も含め、ほかのマウント中の画面へキューの変更を知らせるイベント。 */
export const OFFLINE_ACTION_QUEUE_CHANGED_EVENT = "housekeeper:offline-action-queue-changed";

/**
 * 変更の土台にする最新のキュー。画面を離れた後に届いた変更や、その間にほかの画面が積んだ
 * 分を失わないよう、state ではなく localStorage を読む。保存できない環境では `fallback`。
 */
export const latestOfflineActionQueue = (
  fallback: readonly OfflineQueuedAction[],
): readonly OfflineQueuedAction[] => (isStorageStale ? fallback : readOfflineActionQueue());

const writeOfflineActionQueue = (queue: readonly OfflineQueuedAction[]): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
    isStorageStale = false;
  } catch {
    isStorageStale = true;
    // 非致命: private browsing のストレージ制限・容量超過等でも、呼び出し元の
    // React state 側は更新済みのまま処理を継続させる（読み込み側と同様の方針）。
  }
  window.dispatchEvent(new CustomEvent(OFFLINE_ACTION_QUEUE_CHANGED_EVENT, { detail: queue }));
};

/**
 * 新しいアクションをキュー末尾に積み、永続化した上で新しい配列を返す。
 *
 * `id` は省略時に自動採番するが、`useOfflineActionQueue`（#1020）のように積む前に
 * id を確定させ、その id をキーに別ストア（IndexedDBの画像等）へ関連データを保存したい
 * 呼び出し元向けに明示指定もできる。
 */
export const enqueueOfflineAction = (
  queue: readonly OfflineQueuedAction[],
  action: OfflineActionInput,
  householdId: string | null = null,
  id: string = crypto.randomUUID(),
): OfflineQueuedAction[] => {
  const entry: OfflineQueuedAction = {
    ...action,
    id,
    queuedAt: new Date().toISOString(),
    householdId,
  };
  const next = [...queue, entry];
  writeOfflineActionQueue(next);
  return next;
};

/** 指定idのアクションをキューから取り除き、永続化した上で新しい配列を返す。 */
export const dequeueOfflineAction = (
  queue: readonly OfflineQueuedAction[],
  id: string,
): OfflineQueuedAction[] => {
  const next = queue.filter((a) => a.id !== id);
  writeOfflineActionQueue(next);
  return next;
};

/**
 * #1053: このキューは `user_id` を含まない固定キーで永続化されるため、同一ブラウザで
 * 別アカウントへログインし直すと前のユーザーのキューがそのまま引き継がれ、RLSにより
 * 対象行が見えないエラーでリプレイが詰まる可能性がある。`AuthProvider` の
 * `SIGNED_OUT` ハンドラから呼び、ログアウト時に必ず空にする。
 */
export const clearOfflineActionQueue = (): void => {
  if (typeof window === "undefined") return;
  isStorageStale = false;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 非致命: private browsing 等でlocalStorageにアクセスできない場合も、
    // ログアウト処理自体は継続させる。
  }
  window.dispatchEvent(new Event("housekeeper:offline-action-queue-cleared"));
};

/**
 * #1379: 送信待ちの「アラートから買い物リストへ追加」が対象にしている在庫アイテム id。
 * 画面の「追加済み」判定に含め、オフライン中に同じアラートを二重に積まないために使う。
 */
export const queuedAddAlertLinkedItemIds = (queue: readonly OfflineQueuedAction[]): Set<string> =>
  new Set(
    queue.flatMap((action) =>
      action.kind === "add-alert" && action.payload.linked_item_id
        ? [action.payload.linked_item_id]
        : [],
    ),
  );

/** #1379: 送信待ちの「購入確定」が対象にしている買い物リスト行の id。 */
export const queuedPurchaseShoppingItemIds = (queue: readonly OfflineQueuedAction[]): Set<string> =>
  new Set(
    queue.flatMap((action) => (action.kind === "purchase" ? [action.payload.shoppingItemId] : [])),
  );

/**
 * #1379: 同じ対象へのアクションがすでにキューにあるか。
 * - 購入確定: 同じ買い物リスト行（shoppingItemId）
 * - アラートからの追加: 同じ在庫アイテム（linked_item_id）。紐づけが無い場合は同じ名前
 * 再送時に `upsertShoppingItem` が数量を足し込むため、重複を積むと数量が増えてしまう。
 */
export const hasQueuedDuplicate = (
  queue: readonly OfflineQueuedAction[],
  action: OfflineActionInput,
): boolean =>
  queue.some((queued) => {
    if (action.kind === "purchase") {
      return (
        queued.kind === "purchase" &&
        queued.payload.shoppingItemId === action.payload.shoppingItemId
      );
    }
    if (queued.kind !== "add-alert") return false;
    const linkedId = action.payload.linked_item_id ?? null;
    if (linkedId) return queued.payload.linked_item_id === linkedId;
    return !queued.payload.linked_item_id && queued.payload.name === action.payload.name;
  });
