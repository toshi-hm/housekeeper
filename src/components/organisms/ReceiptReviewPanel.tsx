import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import {
  ReceiptLineItemRow,
  type ReceiptRowStatus,
} from "@/components/molecules/ReceiptLineItemRow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useStoreNameSuggestions } from "@/hooks/useItemLots";
import { useCreateItem } from "@/hooks/useItems";
import { useCategories, useStorageLocations } from "@/hooks/useMasterData";
import { useReceiptPriceHistory } from "@/hooks/useReceiptPriceHistory";
import { computeReceiptPriceIncreaseAlert } from "@/lib/receiptPriceAlert";
import {
  createBlankDraftItem,
  draftItemToFormValues,
  isReceiptDraftMissingName,
  isReceiptDraftValid,
  type ReceiptDraftItem,
} from "@/types/receipt";

interface BulkRegisterResult {
  succeeded: number;
  failed: number;
}

interface ReceiptReviewPanelProps {
  drafts: ReceiptDraftItem[];
  /** レシート全体から抽出した店舗名（品目ごとではない、#859）。 */
  storeName: string | null;
  onDraftsChange: (drafts: ReceiptDraftItem[]) => void;
  onStoreNameChange: (storeName: string | null) => void;
  onDone: (result: BulkRegisterResult) => void;
}

/** レビュー一覧全体。読み込み中/空状態、フッター固定の一括登録ボタンを持つ
 *  organism（receipt-scan.md「フロントエンド」節）。カテゴリ/保管場所の
 *  選択肢取得と一括登録（既存 `useCreateItem` へのループ委譲）を自分で持つ。
 *  各行の店舗別価格上昇アラート（#941）も、`useReceiptPriceHistory` で取得した
 *  履歴と行ごとの商品名/現在の店舗名/単価から `computeReceiptPriceIncreaseAlert`
 *  でここで判定し、`ReceiptLineItemRow` に渡す（登録はブロックしない）。 */
export const ReceiptReviewPanel = ({
  drafts,
  storeName,
  onDraftsChange,
  onStoreNameChange,
  onDone,
}: ReceiptReviewPanelProps) => {
  const { t } = useTranslation("receiptScan");
  const { t: ti } = useTranslation("items");
  const { data: categories = [] } = useCategories();
  const { data: locations = [] } = useStorageLocations();
  const { data: storeNameSuggestions = [] } = useStoreNameSuggestions();
  const { data: priceHistory = [] } = useReceiptPriceHistory();
  const createItem = useCreateItem();

  const [rowStatus, setRowStatus] = useState<Record<string, ReceiptRowStatus>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showNameErrors, setShowNameErrors] = useState(false);
  const rowsRef = useRef<HTMLDivElement>(null);
  // 失敗行の再試行を挟んでも完了画面に全体の登録件数を出すため、実行をまたいで累積する。
  const totalSucceededRef = useRef(0);

  // handleBulkRegisterはループ中に非同期でawaitを挟むため、ループ開始時に
  // 閉じ込めた`drafts`は途中でユーザーが失敗行を削除しても更新されない古い
  // スナップショットのままになる（#923）。ループ終了時点の最新のdraftsを
  // 参照できるよう、propの値を常にrefへ同期しておく。
  const draftsRef = useRef(drafts);
  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);

  const updateDraft = (id: string, patch: Partial<ReceiptDraftItem>) => {
    onDraftsChange(drafts.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  // #923: 失敗行もここから削除できる（ReceiptLineItemRowのtrashボタンはpending/
  // failed両方で表示）。rowStatusも一緒に掃除し、同じidの行が手動追加で
  // 再利用されても古いstatusが残らないようにする。
  const removeDraft = (id: string) => {
    onDraftsChange(drafts.filter((d) => d.id !== id));
    setRowStatus((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const addBlankRow = () => {
    onDraftsChange([...drafts, createBlankDraftItem()]);
  };

  const includedCount = drafts.filter(isReceiptDraftValid).length;

  // 各行を順番に既存useCreateItemへ委譲する。1件の失敗が他行の登録を
  // ブロックしないベストエフォート方針（#694と同じ）。行ごとにインライン状態
  // (registering/success/failed)を反映し、失敗した行だけ再試行できるように
  // 状態は保持したまま返す（receipt-scan.md「フロントエンド」節）。
  const handleBulkRegister = async () => {
    const targets = drafts.filter(isReceiptDraftValid);
    // #1597: 名前のない行を黙って除くと、入力した個数や価格ごと消えてしまう。
    if (drafts.some(isReceiptDraftMissingName)) {
      // 行が多いとエラーが画面外になるため、描画を済ませてから最初の行へ移る。
      flushSync(() => setShowNameErrors(true));
      const first = rowsRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      first?.focus();
      first?.scrollIntoView?.({ block: "center" });
      return;
    }
    if (targets.length === 0) return;

    setIsSubmitting(true);
    const succeededIds = new Set<string>();
    let failed = 0;
    for (const draft of targets) {
      setRowStatus((prev) => ({ ...prev, [draft.id]: "registering" }));
      try {
        await createItem.mutateAsync({
          values: draftItemToFormValues(draft, storeName),
          forceNew: true,
          registrationId: draft.id,
        });
        succeededIds.add(draft.id);
        totalSucceededRef.current += 1;
        setRowStatus((prev) => ({ ...prev, [draft.id]: "success" }));
      } catch {
        failed += 1;
        setRowStatus((prev) => ({ ...prev, [draft.id]: "failed" }));
      }
    }
    setIsSubmitting(false);

    if (failed === 0) {
      onDone({ succeeded: totalSucceededRef.current, failed });
      return;
    }
    // 失敗行が残る場合は一覧に留まり、再試行できるようにする。成功済みの行は
    // 一覧から取り除いて二重登録を防ぐ。ループ中に手動削除された行（#923）を
    // 誤って復活させないよう、閉じ込めたdraftsではなくdraftsRef.currentを使う。
    onDraftsChange(draftsRef.current.filter((d) => !succeededIds.has(d.id)));
  };

  // レシート全体から抽出した店舗名（品目ごとではない）を確認・編集するヘッダー欄。
  // #697 の店舗名入力欄（ItemForm）と同じサジェストパターンを流用する。
  const storeNameField = (
    <div className="space-y-2">
      <Label htmlFor="receipt-store-name">{ti("storeName")}</Label>
      <Input
        id="receipt-store-name"
        type="text"
        list="receipt-store-name-suggestions"
        value={storeName ?? ""}
        placeholder={ti("storeNamePlaceholder")}
        disabled={isSubmitting}
        onChange={(e) => onStoreNameChange(e.target.value === "" ? null : e.target.value)}
      />
      <datalist id="receipt-store-name-suggestions">
        {storeNameSuggestions.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <p className="text-xs text-muted-foreground">{t("storeNameHint")}</p>
    </div>
  );

  if (drafts.length === 0) {
    return (
      <div className="space-y-4">
        {storeNameField}
        <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
          <p className="text-lg font-medium">{t("reviewEmpty")}</p>
          <Button size="sm" variant="outline" className="mt-4" onClick={addBlankRow}>
            <Plus className="mr-2 h-4 w-4" />
            {t("addRow")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-20">
      {storeNameField}
      <div ref={rowsRef} className="space-y-2">
        {drafts.map((draft) => (
          <ReceiptLineItemRow
            key={draft.id}
            draft={draft}
            categories={categories}
            locations={locations}
            status={rowStatus[draft.id] ?? "pending"}
            disabled={isSubmitting}
            nameError={
              showNameErrors && isReceiptDraftMissingName(draft) ? t("nameRequired") : undefined
            }
            priceAlert={computeReceiptPriceIncreaseAlert(
              priceHistory,
              draft.name,
              storeName,
              draft.unitPrice,
            )}
            onChange={(patch) => updateDraft(draft.id, patch)}
            onRemove={() => removeDraft(draft.id)}
          />
        ))}
      </div>

      <Button variant="outline" size="sm" onClick={addBlankRow} disabled={isSubmitting}>
        <Plus className="mr-2 h-4 w-4" />
        {t("addRow")}
      </Button>

      <div className="fixed inset-x-0 bottom-16 z-40 border-t bg-background p-4 lg:bottom-0 lg:left-64 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-2xl">
          <Button
            className="w-full"
            disabled={
              (includedCount === 0 && !drafts.some(isReceiptDraftMissingName)) || isSubmitting
            }
            onClick={() => void handleBulkRegister()}
          >
            {isSubmitting ? t("registering") : t("bulkRegister", { count: includedCount })}
          </Button>
        </div>
      </div>
    </div>
  );
};
