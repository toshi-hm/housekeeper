/**
 * 名前空間 UUID と名前から、RFC 9562 の UUID v5（SHA-1 ベース）を作る。
 * 同じ入力からは常に同じ UUID が得られるため、リトライしても同じ行を指せる。
 */
export const uuidV5 = async (name: string, namespace: string): Promise<string> => {
  const namespaceHex = namespace.replaceAll("-", "");
  if (!/^[0-9a-f]{32}$/i.test(namespaceHex))
    throw new Error(`Invalid namespace UUID: ${namespace}`);
  const namespaceBytes = Uint8Array.from(
    namespaceHex.match(/../g)!.map((byte) => parseInt(byte, 16)),
  );
  const nameBytes = new TextEncoder().encode(name);
  const input = new Uint8Array(namespaceBytes.length + nameBytes.length);
  input.set(namespaceBytes);
  input.set(nameBytes, namespaceBytes.length);

  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", input)).slice(0, 16);
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50; // version 5
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 / 9562 variant

  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** 買い物リストの購入確定で新規作成する在庫アイテム ID 用の名前空間（固定値。変更しないこと）。 */
const PURCHASE_ITEM_ID_NAMESPACE = "0b8f4d36-5c1e-4f5a-9a51-3f0f6d1c7e21";

/**
 * 購入確定で新規作成する在庫アイテムの ID を、買い物リスト行の ID から決める。
 *
 * shopping_list_items の RLS は `created_item_id` が既存の items を指すことを要求するため、
 * ID の予約はアイテム作成後にしか書けない。作成後・予約前に通信が切れても、
 * 次の試行が同じ ID を upsert するので、在庫アイテムが二重に作られない。
 */
export const purchaseItemIdFor = (shoppingItemId: string): Promise<string> =>
  uuidV5(shoppingItemId, PURCHASE_ITEM_ID_NAMESPACE);

/** 購入確定・新規登録で追加するロット ID 用の名前空間（固定値。変更しないこと）。 */
const PURCHASE_LOT_ID_NAMESPACE = "6a1d2f4e-8b3c-4e7a-b5d9-2c4f8e0a1b37";

/**
 * 購入確定で既存アイテム（linked / バーコード一致 / 復活）に追加するロットの ID を、
 * 買い物リスト行の ID と追加先のアイテム ID から決める（#1404）。
 *
 * ロット作成と `created_item_id` の予約は別リクエストのため、その間で通信が切れて
 * キューから再送されても、同じ ID の insert は一意制約で弾かれ、ロットが二重に作られない。
 * 新規登録（`createItem`）でも、登録 1 回ごとの ID を渡して同じように使う。
 */
export const purchaseLotIdFor = (shoppingItemId: string, itemId: string): Promise<string> =>
  uuidV5(`${shoppingItemId}:${itemId}`, PURCHASE_LOT_ID_NAMESPACE);
