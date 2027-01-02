import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  dequeueOfflineAction,
  enqueueOfflineAction,
  hasQueuedDuplicate,
  latestOfflineActionQueue,
  OFFLINE_ACTION_QUEUE_CHANGED_EVENT,
  type OfflineQueuedAction,
  readOfflineActionQueue,
} from "@/lib/offlineActionQueue";
import {
  clearAllPendingPurchaseImages,
  discardPendingPurchaseImage,
  storePendingPurchaseImage,
} from "@/lib/offlinePendingPurchaseImage";
import { ConcurrentUpdateError, OfflineError } from "@/lib/requireOnline";
import { isNetworkFetchError, isPermanentReplayError } from "@/lib/supabaseErrors";
import { useToast } from "@/lib/toast-context";
import type { PurchaseInput, UpsertShoppingItemInput } from "@/types/shopping";

/** #1403: キューが残っている間の定期再送の初回間隔と上限（バックオフ）。 */
export const OFFLINE_QUEUE_RETRY_BASE_MS = 30_000;
export const OFFLINE_QUEUE_RETRY_MAX_MS = 5 * 60_000;

/** `queuePurchase`/`queueAddAlert` の呼び出し結果。`"sent"` はオンラインで実際に
 *  実行できたことを、`"queued"` はオフラインのためキューに積んだだけであることを表す。 */
type OfflineQueueSendResult<TResult> =
  { status: "sent"; result: TResult } | { status: "queued" } | { status: "blocked" };

export interface UseOfflineActionQueueOptions<TPurchaseResult, TAddAlertResult> {
  /** Queue entries are bound to the household that was active when created. */
  householdId: string | null;
  /** Must fetch current membership from Supabase when replay begins. */
  getCurrentHouseholdId: () => Promise<string>;
  /** オンライン時に実際に呼び出す `purchaseShoppingItem` 相当の関数。
   *  `usePurchaseShoppingItem().mutateAsync` を渡す想定（この関数自体の
   *  onSuccess/onError — クエリ無効化・エラートースト — がそのまま活きる）。 */
  purchase: (input: PurchaseInput) => Promise<TPurchaseResult>;
  /** オンライン時に実際に呼び出す `upsertShoppingItem` 相当の関数。
   *  `useUpsertShoppingItem().mutateAsync` を渡す想定。 */
  addAlert: (input: UpsertShoppingItemInput) => Promise<TAddAlertResult>;
  /**
   * #1020: キューに積んだ「購入確定」が再接続後にリプレイされ成功した直後に呼ばれる。
   * ダイアログで選択された画像は `PurchaseInput` 自体に含められずキューに積めないため、
   * `queuePurchase` の第2引数で渡された画像を（あれば）IndexedDBへ一時保存しておき、
   * リプレイ成功時にこのコールバックへ purchase の結果と紐づけて渡す。呼び出し元
   * （`_auth.shopping.tsx`）はここで `takePendingPurchaseImage` を使って画像を取り出し、
   * アップロードする。失敗しても購入確定自体のリプレイ成功は取り消さない。
   */
  afterPurchaseReplayed?: (
    result: TPurchaseResult,
    actionId: string,
    input: PurchaseInput,
  ) => Promise<void> | void;
}

export interface UseOfflineActionQueueResult<TPurchaseResult, TAddAlertResult> {
  /** 現在キューに積まれているオフラインアクション数。 */
  queueLength: number;
  /** 現在キューに積まれているアクションそのもの（#1021）。UI側で内容の確認・
   *  個別破棄（`discardQueuedAction`）の導線を出すために公開している。積まれた順。 */
  queuedActions: OfflineQueuedAction[];
  /** 現在の世帯と異なる、または世帯不明のqueueがあり自動再生を止めている。 */
  householdMismatch: boolean;
  /** membershipを再取得して明示的に再同期を試みる。 */
  retryQueuedActions: () => void;
  /** 指定したアクションをユーザー操作でキューから取り除く（#1021）。`replay` の
   *  自動判定とは独立した、UIからの明示的な手動破棄用。同期は行わない —
   *  そのアクションの内容は失われる。 */
  discardQueuedAction: (id: string) => void;
  /** `purchaseShoppingItem` 呼び出しをオフライン対応でラップする。オンラインなら
   *  そのまま実行し、オフライン（またはリクエスト直前にオフラインへ変わった場合）は
   *  キューへ積んで `{ status: "queued" }` を返す。
   *  `pendingImageFile`（#1020）: 購入確定ダイアログで選択・撮影されたローカル画像。
   *  キューへ積む場合のみ、生成したアクションidをキーにIndexedDBへ保存し、リプレイ
   *  成功時に `afterPurchaseReplayed` へ引き継ぐ。外部URLから取得する画像（バーコード
   *  提案画像等）はオフラインでは取得できないため対象外 — 呼び出し元で従来通り扱う。 */
  queuePurchase: (
    input: PurchaseInput,
    pendingImageFile?: File | null,
  ) => Promise<OfflineQueueSendResult<TPurchaseResult>>;
  /** `upsertShoppingItem`（アラートから買い物リストへ追加）呼び出しをオフライン対応で
   *  ラップする。挙動は `queuePurchase` と同様。 */
  queueAddAlert: (
    input: UpsertShoppingItemInput,
  ) => Promise<OfflineQueueSendResult<TAddAlertResult>>;
}

/**
 * #981: 買い物中モードの「購入確定」「アラートから買い物リストへ追加」の2アクションに
 * 限定したオフライン耐性強化。`docs/specs/features/pwa.md` の既存方針（編集系はオフライン時
 * エラー表示で抑止し、キューイングしない）に対する、この2アクションだけの明示的な例外
 * （`docs/specs/features/shopping-mode.md` 拡張1）。
 *
 * `useShoppingList.ts` 自体のオンライン専用契約（`requireOnline()` で即座に `OfflineError`）は
 * 変更しない。このフックは呼び出し元（`_auth.shopping.tsx` の `ShoppingModeView` 呼び出し箇所）
 * だけがオプトインして使う薄いラッパーで、オフライン時は `localStorage` ベースのキュー
 * （`src/lib/offlineActionQueue.ts`）に積み、`window` の `online` イベント（再接続検知）、
 * 画面復帰（`visibilitychange` / `focus`）、キューが残っている間のバックオフ付き定期再送
 * （#1403）で自動的にリプレイする。
 *
 * リプレイは積まれた順に1件ずつ実行する:
 * - 成功: キューから取り除く
 * - `ConcurrentUpdateError`（#952の楽観的排他制御パターン）: このアクションだけ諦めて
 *   キューから取り除き、次のアクションのリプレイを継続する（自動マージはしない。ユーザーへの
 *   通知は渡された `purchase`/`addAlert` 自体の `onError` に委ねる）
 * - 恒久的エラー（`isPermanentReplayError`、#1021。PostgreSQLの制約違反等、同じ
 *   ペイロードで再送しても確実に同じ結果になると判断できるエラーのみの狭い許可
 *   リスト方式、判定基準は `src/lib/supabaseErrors.ts` 参照）: このアクションを
 *   キューから取り除いてユーザーへトースト通知し、次のアクションのリプレイを継続する。
 *   1件の恒久的失敗が先頭に残り続けて以降の同期が完全に止まる事態を防ぐ
 * - `OfflineError` / ネットワーク起因のfetch失敗（`isNetworkFetchError`, #1022）
 *   （リプレイ中に再びオフラインへ変わった、または一時的な通信断）: このアクション・
 *   残りはキューに残したままリプレイを打ち切り、次の再送のきっかけ（`online` イベント・画面復帰・定期再送）を待つ
 * - その他の判別できない想定外のエラー: 恒久的と誤判定してユーザーの操作を失わない
 *   よう、保守的にこのアクション・残りをキューに残したままリプレイを打ち切る
 *
 * キューの内容は `queuedActions` で公開しており、`_auth.shopping.tsx` の
 * `OfflineQueuePanel` から確認・`discardQueuedAction` による個別の手動破棄ができる
 * （#1021: 恒久的エラーの自動判定に該当しない、長時間残り続けるアクションの
 * リカバリ手段）。
 */
export const useOfflineActionQueue = <TPurchaseResult, TAddAlertResult>(
  options: UseOfflineActionQueueOptions<TPurchaseResult, TAddAlertResult>,
): UseOfflineActionQueueResult<TPurchaseResult, TAddAlertResult> => {
  const { toast } = useToast();
  const { t } = useTranslation("shopping");
  const [queue, setQueue] = useState<OfflineQueuedAction[]>(() => readOfflineActionQueue());
  const [householdMismatch, setHouseholdMismatch] = useState(false);
  const queueRef = useRef(queue);
  const optionsRef = useRef(options);
  // Refsはrender中に書き換えない — 毎render後に走るeffectで同期する
  // （useUndoableActionのoptionsRefと同じパターン）。
  useEffect(() => {
    queueRef.current = queue;
    optionsRef.current = options;
  });
  useEffect(() => {
    const handleQueueCleared = () => {
      setQueue([]);
      setHouseholdMismatch(false);
      void clearAllPendingPurchaseImages();
    };
    // 同じタブの、すでに離れた画面が積んだ・取り除いた分も反映する（#1542）。
    const handleQueueChanged = (event: Event) => {
      const next = (event as CustomEvent<OfflineQueuedAction[]>).detail;
      queueRef.current = next;
      setQueue(next);
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === "shopping.offlineActionQueue" && event.newValue === null) {
        handleQueueCleared();
      }
    };
    window.addEventListener("housekeeper:offline-action-queue-cleared", handleQueueCleared);
    window.addEventListener(OFFLINE_ACTION_QUEUE_CHANGED_EVENT, handleQueueChanged);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("housekeeper:offline-action-queue-cleared", handleQueueCleared);
      window.removeEventListener(OFFLINE_ACTION_QUEUE_CHANGED_EVENT, handleQueueChanged);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);
  const replayingRef = useRef(false);

  const enqueue = useCallback(
    (
      action:
        | { kind: "purchase"; payload: PurchaseInput }
        | { kind: "add-alert"; payload: UpsertShoppingItemInput },
      householdId: string,
      id?: string,
    ) => {
      // state の更新関数の中で保存すると、応答を待つ間に画面を離れたとき実行されない（#1542）。
      queueRef.current = enqueueOfflineAction(
        latestOfflineActionQueue(queueRef.current),
        action,
        householdId,
        id,
      );
    },
    [],
  );

  const dequeue = useCallback((id: string) => {
    queueRef.current = dequeueOfflineAction(latestOfflineActionQueue(queueRef.current), id);
  }, []);

  // #1020: 手動破棄・恒久的エラー・楽観的排他の競合など、リプレイされずに諦める
  // ケース共通の後始末。キューからの除去に加え、孤立し得るIndexedDB上の画像も消す。
  const dequeueAndDiscardImage = useCallback(
    (id: string) => {
      dequeue(id);
      void discardPendingPurchaseImage(id);
    },
    [dequeue],
  );

  const replay = useCallback(async () => {
    if (replayingRef.current) return;
    replayingRef.current = true;
    try {
      if (!navigator.onLine) return;
      let householdId: string;
      try {
        householdId = await optionsRef.current.getCurrentHouseholdId();
      } catch {
        return;
      }
      // リプレイ中に新規enqueueされた分は対象に含めない（次回のreplayに回す）。
      const snapshot = queueRef.current;
      if (snapshot.some((action) => action.householdId !== householdId)) {
        setHouseholdMismatch(true);
        return;
      }
      setHouseholdMismatch(false);
      let succeeded = 0;
      let discarded = 0;
      for (const action of snapshot) {
        // 同期中に破棄された分・別のタブが送信済みの分は送らない。
        const stillQueued = latestOfflineActionQueue(queueRef.current).some(
          (queued) => queued.id === action.id,
        );
        if (!stillQueued) continue;
        try {
          if (action.kind === "purchase") {
            const result = await optionsRef.current.purchase(action.payload);
            dequeue(action.id);
            succeeded += 1;
            // #1020: 画像アップロード等の後処理失敗は、購入確定自体のリプレイ成功を
            // 取り消さない（キューへ戻さない）。エラー通知は呼び出し元に委ねる。
            try {
              await optionsRef.current.afterPurchaseReplayed?.(result, action.id, action.payload);
            } catch {
              // 後処理側で握り潰されなかった想定外の失敗も、ここで無視して継続する。
            }
          } else {
            await optionsRef.current.addAlert(action.payload);
            dequeue(action.id);
            succeeded += 1;
          }
        } catch (err) {
          if (err instanceof ConcurrentUpdateError) {
            // #952: 競合はこのアクションだけ諦める。通知は渡された関数自身の
            // onError に委ね、自動マージはしない。残りのリプレイは継続する。
            dequeueAndDiscardImage(action.id);
            continue;
          }
          if (isPermanentReplayError(err)) {
            // #1021: 恒久的エラー（バリデーション等、同じ内容で再送しても確実に
            // 失敗すると判断できるもの）はこのアクションだけ諦めてキューから
            // 取り除く。先頭で永久に詰まって以降の同期が完全停止するのを防ぐため、
            // 残りのリプレイは継続する。
            dequeueAndDiscardImage(action.id);
            discarded += 1;
            continue;
          }
          // OfflineError、ネットワーク起因のfetch失敗（#1022）、またはその他の
          // 判別できない想定外のエラー。恒久的と誤判定してユーザーの操作を失わない
          // よう、保守的にこのアクション・残りをキューに残したままリプレイを打ち切る。
          break;
        }
      }
      const latest = [...latestOfflineActionQueue(queueRef.current)];
      if (latest.length !== queueRef.current.length) {
        queueRef.current = latest;
        setQueue(latest);
      }
      if (succeeded > 0) {
        toast(t("offlineQueueReplaySuccess", { count: succeeded }), "success");
      }
      if (discarded > 0) {
        toast(t("offlineQueueReplayDiscarded", { count: discarded }), "error");
      }
    } finally {
      replayingRef.current = false;
    }
  }, [dequeue, dequeueAndDiscardImage, t, toast]);

  const retryQueuedActions = useCallback(() => {
    void replay();
  }, [replay]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    // マウント時点で既にオンラインかつキューが残っている（前回セッションでオフライン
    // のまま積まれた等）場合は、再接続イベントを待たずに即座にリプレイを試みる。
    if (navigator.onLine && queueRef.current.length > 0) {
      void replay();
    }
    const handleOnline = () => void replay();
    // #1403: 弱電波で fetch だけが失敗した場合 navigator.onLine は true のままなので、
    // 電波が戻っても online イベントは発火しない。画面に戻った（visible）・
    // フォーカスが戻ったときにも、キューが残っていれば再送を試みる。
    const handleResume = () => {
      if (document.visibilityState === "hidden") return;
      if (queueRef.current.length > 0) void replay();
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
    };
    // replay自体は常にqueueRef/optionsRefの最新値を参照するため、マウント時に
    // 一度だけ判定・購読すればよい。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // #1403: 買い物中モードを開いたまま画面を見続けている場合は、visibilitychange も
  // focus も起きない。キューが残っている間はバックオフ付きで定期的に再送を試みる
  // （30 秒 → 60 秒 → 120 秒 → … 最大 5 分）。キューが空になったら間隔を戻す。
  const hasQueuedActions = queue.length > 0;
  useEffect(() => {
    if (!hasQueuedActions) return;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 再送中にキューが空になる・アンマウントされると cleanup が先に走る。その後に
    // replay() が終わっても、止める手段の無いタイマーを張り直さないようにする。
    let cancelled = false;
    const schedule = () => {
      if (cancelled) return;
      const delay = Math.min(
        OFFLINE_QUEUE_RETRY_BASE_MS * 2 ** attempt,
        OFFLINE_QUEUE_RETRY_MAX_MS,
      );
      timer = setTimeout(() => {
        attempt += 1;
        void replay().finally(schedule);
      }, delay);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [hasQueuedActions, replay]);

  const queuePurchase = useCallback(
    async (
      input: PurchaseInput,
      pendingImageFile?: File | null,
    ): Promise<OfflineQueueSendResult<TPurchaseResult>> => {
      // #1020: キューに積む場合だけ id を先に確定し、選択済みの画像があれば同じ id で
      // IndexedDBへ保存しておく。取り出しは replay 成功時の afterPurchaseReplayed で行う。
      const enqueueWithPendingImage = async () => {
        const householdId = optionsRef.current.householdId;
        if (!householdId) return false;
        // #1379: 同じ行の購入確定がすでに送信待ちなら積み直さない（二重購入を防ぐ）。
        if (
          hasQueuedDuplicate(latestOfflineActionQueue(queueRef.current), {
            kind: "purchase",
            payload: input,
          })
        )
          return true;
        const id = crypto.randomUUID();
        if (pendingImageFile) await storePendingPurchaseImage(id, pendingImageFile);
        enqueue({ kind: "purchase", payload: input }, householdId, id);
        return true;
      };
      if (!navigator.onLine) {
        return (await enqueueWithPendingImage()) ? { status: "queued" } : { status: "blocked" };
      }
      try {
        const result = await optionsRef.current.purchase(input);
        return { status: "sent", result };
      } catch (err) {
        // #1022: navigator.onLine は true のままでも、弱電波・輻輳等で実際の
        // fetch自体が失敗することがある（`isNetworkFetchError`）。この場合も
        // OfflineError と同様にキューへ積み、操作内容を失わないようにする。
        if (err instanceof OfflineError || isNetworkFetchError(err)) {
          return (await enqueueWithPendingImage()) ? { status: "queued" } : { status: "blocked" };
        }
        throw err;
      }
    },
    [enqueue],
  );

  // #1379: 同じ在庫のアラート追加がすでに送信待ちなら積み直さない。再送時に
  // upsertShoppingItem が数量を足し込むため、重複を積むと数量が増えてしまう。
  const enqueueAddAlert = useCallback(
    (input: UpsertShoppingItemInput, householdId: string) => {
      if (
        hasQueuedDuplicate(latestOfflineActionQueue(queueRef.current), {
          kind: "add-alert",
          payload: input,
        })
      )
        return;
      enqueue({ kind: "add-alert", payload: input }, householdId);
    },
    [enqueue],
  );

  const queueAddAlert = useCallback(
    async (input: UpsertShoppingItemInput): Promise<OfflineQueueSendResult<TAddAlertResult>> => {
      if (!navigator.onLine) {
        const householdId = optionsRef.current.householdId;
        return householdId
          ? (enqueueAddAlert(input, householdId), { status: "queued" })
          : { status: "blocked" };
      }
      try {
        const result = await optionsRef.current.addAlert(input);
        return { status: "sent", result };
      } catch (err) {
        // #1022: queuePurchase と同様、navigator.onLine が true でも実際の
        // fetch失敗はキュー対象に含める。
        if (err instanceof OfflineError || isNetworkFetchError(err)) {
          const householdId = optionsRef.current.householdId;
          return householdId
            ? (enqueueAddAlert(input, householdId), { status: "queued" })
            : { status: "blocked" };
        }
        throw err;
      }
    },
    [enqueueAddAlert],
  );

  return {
    queueLength: queue.length,
    queuedActions: queue,
    householdMismatch:
      householdMismatch ||
      (queue.length > 0 &&
        queue.some((action) => action.householdId !== (options.householdId ?? null))),
    retryQueuedActions,
    discardQueuedAction: dequeueAndDiscardImage,
    queuePurchase,
    queueAddAlert,
  };
};
