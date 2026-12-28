import type { ShoppingItem, UpsertShoppingItemInput } from "@/types/shopping";

/**
 * 新規追加しようとしている買い物リスト入力に対して、既存の planned 行の中から
 * 統合すべき重複行を探す。同一 linked_item_id の行を優先し、なければ同名（前後空白を
 * 無視し大文字小文字を区別しない）の行を重複とみなす (#522, #447)。
 *
 * 同名でも、別々の在庫アイテムに紐づく行は統合しない。統合すると、購入した在庫が
 * 相手のアイテムに入り、追加するたびに希望数が増え続けるため (#1525)。
 *
 * `useShoppingList.ts`（手動追加・テンプレート適用）と `autoReorder.ts`
 * （自動追加）の両方から参照される共有ロジック。両者を同じファイルに置くと
 * `autoReorder.ts` → `useShoppingList.ts` → `useItemLots.ts`/`useItems.ts` →
 * `autoReorder.ts` の循環importになるため、依存のない単独モジュールに分離している。
 */
export const findDuplicatePlannedItem = (
  plannedRows: readonly ShoppingItem[],
  input: Pick<UpsertShoppingItemInput, "name" | "linked_item_id">,
): ShoppingItem | undefined => {
  const normalizedName = input.name.trim().toLowerCase();
  const linkedRow = input.linked_item_id
    ? plannedRows.find((row) => row.linked_item_id === input.linked_item_id)
    : undefined;
  return (
    linkedRow ??
    plannedRows.find(
      (row) =>
        !(input.linked_item_id && row.linked_item_id) &&
        row.name.trim().toLowerCase() === normalizedName,
    )
  );
};
