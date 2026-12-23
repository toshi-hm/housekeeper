import { z } from "zod";

import { toLocalDateKey } from "@/lib/dateUtils";
import {
  type Category,
  dropExpiryForDailyGoods,
  EXPIRY_TYPES,
  type ExpiryType,
  type Item,
  ITEM_TYPES,
  type ItemType,
  type StorageLocation,
} from "@/types/item";

/**
 * データエクスポート機能（#66 / #358 / #381）の純粋関数群。
 * DOM API（Blob / URL.createObjectURL）に依存するのは `downloadTextFile` のみで、
 * それ以外はすべてテスト容易な純関数として実装する。
 */

// --- CSV encoding helpers ---

/** Excel（特に日本語版）が UTF-8 CSV を文字化けせず開けるよう先頭に付与する BOM。 */
const CSV_BOM = "﻿";

/** スプレッドシートソフトが数式として評価しうる先頭文字（CSVインジェクション対策、#677）。 */
const FORMULA_TRIGGER_CHARS = /^[=+\-@\t\r]/;

const escapeCsvField = (value: string): string => {
  // 外部API由来の値（バーコード検索結果の商品名等）がそのままセルに入り得るため、
  // 数式と解釈される先頭文字にはシングルクオートを付与して無害化する（#677）。
  const sanitized = FORMULA_TRIGGER_CHARS.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(sanitized)) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
};

const toCsvLine = (fields: (string | number | null | undefined)[]): string =>
  fields
    .map((field) => escapeCsvField(field === null || field === undefined ? "" : String(field)))
    .join(",");

const buildCsv = (header: string[], rows: (string | number | null | undefined)[][]): string => {
  const lines = [toCsvLine(header), ...rows.map((row) => toCsvLine(row))];
  return CSV_BOM + lines.join("\r\n");
};

// --- Items export (#358) ---

/** #358 で指定されたヘッダー。CSV はスプレッドシート用の固定フォーマットとして
 *  UI 言語に関わらず日本語ヘッダーを既定とする（呼び出し側で上書き可能）。 */
export const DEFAULT_ITEMS_CSV_HEADER = [
  "名前",
  "バーコード",
  "カテゴリ",
  "保管場所",
  "個数",
  "内容量",
  "単位",
  "期限",
  "購入日",
  "メモ",
] as const;

export const itemsToCSV = (
  items: Item[],
  categories: Pick<Category, "id" | "name" | "kind">[],
  locations: Pick<StorageLocation, "id" | "name">[],
  header: string[] = [...DEFAULT_ITEMS_CSV_HEADER],
): string => {
  const categoryMap = new Map(categories.map((c) => [c.id, c.name]));
  const locationMap = new Map(locations.map((l) => [l.id, l.name]));
  // 日用品（カテゴリを後から daily_goods に切り替えたアイテムを含む）は「期限なし」
  // として扱う。ダッシュボードと同じ dropExpiryForDailyGoods で、DB に残った古い
  // expiry_date/expiry_type を書き出す前に落とす（#953）。
  const categoryById: Record<string, Pick<Category, "kind"> | undefined> = Object.fromEntries(
    categories.map((c) => [c.id, { kind: c.kind }]),
  );
  const displayItems = dropExpiryForDailyGoods(items, categoryById);

  const rows = displayItems.map((item) => [
    item.name,
    item.barcode ?? "",
    item.category_id ? (categoryMap.get(item.category_id) ?? "") : "",
    item.storage_location_id ? (locationMap.get(item.storage_location_id) ?? "") : "",
    item.units,
    item.content_amount,
    item.content_unit,
    item.expiry_date ?? "",
    item.purchase_date ?? "",
    item.notes ?? "",
  ]);

  return buildCsv(header, rows);
};

/** 1ロット分のバックアップ用データ。`item_lots` の実体をそのまま持ち回る（#693）。 */
export interface ItemLotExport {
  /** 同じDBへの上書きで既存の冷凍履歴との対応を保つ。別DBでは新しいIDを採番する。 */
  id?: string;
  origin_lot_id?: string | null;
  units: number;
  /** 購入時の数量。units は残量なので、これが無いと復元後に過去の支出・購入履歴が変わる。 */
  purchased_units: number;
  opened_remaining: number | null;
  unit_price: number | null;
  purchase_date: string | null;
  expiry_date: string | null;
  /** 購入先の店舗名。null = 未設定（#697、後方互換: 追加前のv2バックアップは常に null）。 */
  store_name: string | null;
  /** このロットの開封日時。null = 未開封、または未設定（#974、後方互換: 追加前のv2バックアップは常に null）。 */
  opened_at: string | null;
  frozen_at?: string | null;
  thawed_at?: string | null;
  freeze_days?: number | null;
  thaw_days?: number | null;
}

interface ItemExportV2 {
  name: string;
  barcode: string | null;
  content_amount: number;
  content_unit: string;
  /** 「賞味期限」/「消費期限」の区別（#714）。null = 未設定・区別なし（#746、後方互換: 追加前のv2バックアップは常に null）。 */
  expiry_type: ExpiryType | null;
  /** 保証期限。証明写真は世帯の Storage に紐付くためバックアップに含めない。 */
  warranty_until: string | null;
  /** アイテム種別の個別上書き。null = カテゴリの kind に従う（#973、後方互換: 追加前のv2バックアップは常に null）。 */
  item_type: ItemType | null;
  notes: string | null;
  minimum_stock: number | null;
  auto_reorder: boolean;
  reorder_threshold: number | null;
  /** 開封後使用推奨日数の個別上書き（#973、後方互換: 追加前のv2バックアップは常に null）。 */
  days_use_after_opening: number | null;
  /** 消費ペース予測ベースの自動追加しきい値（日数）（#973、後方互換: 追加前のv2バックアップは常に null）。 */
  reorder_lead_days: number | null;
  /** 保管場所の写真上の相対位置（#973、後方互換: 追加前のv2バックアップは常に null）。 */
  pin_x: number | null;
  pin_y: number | null;
  lots: ItemLotExport[];
}

interface ItemsExportPayloadV2 {
  exported_at: string;
  version: 2;
  items: ItemExportV2[];
}

/**
 * #693: `items` テーブルの行（＝`item_lots` から再計算される集約値。複数ロットが
 * あるアイテムは `expiry_date` が最も早い1件しか残らない）をそのままバックアップに
 * 書き出すと、ロット単位の期限・購入日・数量が失われる。v2 ではロット配列
 * （`lotsByItemId`）をアイテムごとに個別に持たせ、ロットの粒度を保持する。
 * 復元側（`jsonToItems`）は引き続き旧 v1 形式も読み込める。
 */
export const itemsToJSON = (
  items: Item[],
  lotsByItemId: Map<string, ItemLotExport[]>,
  now: () => Date = () => new Date(),
): string => {
  const payload: ItemsExportPayloadV2 = {
    exported_at: now().toISOString(),
    version: 2,
    items: items.map((item) => ({
      name: item.name,
      barcode: item.barcode ?? null,
      content_amount: item.content_amount,
      content_unit: item.content_unit,
      expiry_type: item.expiry_type ?? null,
      warranty_until: item.warranty_until ?? null,
      item_type: item.item_type ?? null,
      notes: item.notes ?? null,
      minimum_stock: item.minimum_stock ?? null,
      auto_reorder: item.auto_reorder ?? false,
      reorder_threshold: item.reorder_threshold ?? null,
      days_use_after_opening: item.days_use_after_opening ?? null,
      reorder_lead_days: item.reorder_lead_days ?? null,
      pin_x: item.pin_x ?? null,
      pin_y: item.pin_y ?? null,
      // 通常は全アイテムが >=1 件のロットを持つが、取得漏れ等で空だった場合に
      // 備え、アイテム自身の集約値を1ロットとしてフォールバックする。
      lots: lotsByItemId.get(item.id) ?? [
        {
          units: item.units,
          purchased_units: item.units,
          opened_remaining: item.opened_remaining ?? null,
          unit_price: null,
          purchase_date: item.purchase_date ?? null,
          expiry_date: item.expiry_date ?? null,
          store_name: null,
          opened_at: item.opened_at ?? null,
          frozen_at: null,
          thawed_at: null,
          freeze_days: null,
          thaw_days: null,
          origin_lot_id: null,
        },
      ],
    })),
  };
  return JSON.stringify(payload, null, 2);
};

// --- Items import (#657) ---

/** 1ロット分のインポート入力。`createLot` にほぼそのまま渡せる形。 */
const importLotSchema = z
  .object({
    id: z.uuid().optional(),
    origin_lot_id: z.uuid().nullable().optional(),
    units: z.number().int().min(0),
    /** #1435より前のバックアップには存在しないため任意。残量を編集で増やしたロットでは units より小さくなり得る。 */
    purchased_units: z.number().int().min(0).nullable().optional(),
    opened_remaining: z.number().min(0).nullable().optional(),
    unit_price: z.number().int().min(0).nullable().optional(),
    purchase_date: z.iso.date().nullable().optional(),
    expiry_date: z.iso.date().nullable().optional(),
    /** #697より前のv2バックアップには存在しないため任意。無ければ null として扱う。 */
    store_name: z.string().nullable().optional(),
    /** #974より前のバックアップには存在しないため任意。無ければ null（自動遷移に任せる）として扱う。 */
    opened_at: z.iso.datetime({ offset: true }).nullable().optional(),
    frozen_at: z.iso.datetime({ offset: true }).nullable().optional(),
    thawed_at: z.iso.datetime({ offset: true }).nullable().optional(),
    freeze_days: z.number().int().min(1).max(3650).nullable().optional(),
    thaw_days: z.number().int().min(1).max(3650).nullable().optional(),
  })
  .refine(
    (lot) => {
      const frozen = lot.frozen_at ?? null;
      const thawed = lot.thawed_at ?? null;
      const freezeDays = lot.freeze_days ?? null;
      const thawDays = lot.thaw_days ?? null;
      return frozen === null
        ? thawed === null && freezeDays === null && thawDays === null
        : freezeDays !== null &&
            thawDays !== null &&
            (thawed === null || Date.parse(thawed) >= Date.parse(frozen));
    },
    { message: "Invalid lot_freezing_state" },
  );

type ImportLotInput = z.infer<typeof importLotSchema>;

/**
 * インポート対象として受け入れるアイテムのフィールド。`category_id` /
 * `storage_location_id` は別プロジェクトへの移行時には無効な参照になる
 * （現プロジェクトの categories/storage_locations テーブルに存在しない
 * ID を指すため FK 違反になる）ため、意図的に取り込まない。カテゴリ・
 * 保管場所はインポート後に手動で再設定する運用とする。
 */
const importItemBaseSchema = z.object({
  name: z.string().min(1),
  barcode: z.string().nullable().optional(),
  content_amount: z.number().positive(),
  content_unit: z.string().min(1),
  /** #714より前のバックアップには存在しないため任意。無ければ null（区別なし）として扱う（#746）。 */
  expiry_type: z.enum(EXPIRY_TYPES).nullable().optional(),
  /** 保証期限（#1435）。旧バックアップには存在しないため任意。 */
  warranty_until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  /** #973より前のバックアップには存在しないため任意。無ければ null（カテゴリ既定に従う）として扱う。 */
  item_type: z.enum(ITEM_TYPES).nullable().optional(),
  notes: z.string().nullable().optional(),
  minimum_stock: z.number().int().min(0).nullable().optional(),
  auto_reorder: z.boolean().optional(),
  reorder_threshold: z.number().int().min(0).nullable().optional(),
  /** #973より前のバックアップには存在しないため任意。無ければ null（カテゴリ既定に従う）として扱う。 */
  days_use_after_opening: z.number().int().positive().nullable().optional(),
  /** #973より前のバックアップには存在しないため任意。無ければ null（予測残日数による自動追加を使わない）として扱う。 */
  reorder_lead_days: z.number().int().min(0).nullable().optional(),
  /** #973より前のバックアップには存在しないため任意。無ければ null（ピン未設定）として扱う。 */
  pin_x: z.number().min(0).max(1).nullable().optional(),
  pin_y: z.number().min(0).max(1).nullable().optional(),
});

/** v1: ロットの区別がなく、アイテム行自体が単一ロット相当の集約値を持つ旧形式。 */
const importItemV1Schema = importItemBaseSchema
  .extend({
    units: z.number().int().min(0),
    opened_remaining: z.number().min(0).nullable().optional(),
    purchase_date: z.iso.date().nullable().optional(),
    expiry_date: z.iso.date().nullable().optional(),
  })
  // #1092: opened_remaining は content_amount を超えられない（docs/specs/features/inventory.md「バリデーション」）。
  // 手動編集されたバックアップの再インポート等で不整合値が混入するのを防ぐ。
  .refine(
    (item) =>
      item.opened_remaining === null ||
      item.opened_remaining === undefined ||
      item.opened_remaining <= item.content_amount,
    {
      message: "opened_remaining must not exceed content_amount",
      path: ["opened_remaining"],
    },
  );

/** v2: ロット配列を明示的に持つ形式（#693）。 */
const importItemV2Schema = importItemBaseSchema
  .extend({
    lots: z.array(importLotSchema).min(1),
  })
  // #1092: 各ロットの opened_remaining は同一アイテムの content_amount を超えられない。
  .superRefine((item, ctx) => {
    item.lots.forEach((lot, index) => {
      if (
        lot.opened_remaining !== null &&
        lot.opened_remaining !== undefined &&
        lot.opened_remaining > item.content_amount
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "opened_remaining must not exceed content_amount",
          path: ["lots", index, "opened_remaining"],
        });
      }
    });
  });

/** パース後、呼び出し側（`useImportItems`）が扱う正規化済みの形。v1/v2どちらの
 *  ソースから読み込んでも、常に `lots` 配列を持つ。 */
export interface ImportItemInput {
  name: string;
  barcode?: string | null;
  content_amount: number;
  content_unit: string;
  expiry_type?: ExpiryType | null;
  warranty_until?: string | null;
  item_type?: ItemType | null;
  notes?: string | null;
  minimum_stock?: number | null;
  auto_reorder?: boolean;
  reorder_threshold?: number | null;
  days_use_after_opening?: number | null;
  reorder_lead_days?: number | null;
  pin_x?: number | null;
  pin_y?: number | null;
  lots: ImportLotInput[];
}

const importPayloadV1Schema = z.object({
  exported_at: z.string(),
  version: z.literal(1),
  items: z.array(importItemV1Schema),
});

const importPayloadV2Schema = z.object({
  exported_at: z.string(),
  version: z.literal(2),
  items: z.array(importItemV2Schema),
});

/** `jsonToItems` が投げるエラーの理由。i18n キーの切り替えに使う (Key Map パターン)。 */
export type ImportParseErrorReason = "invalid_json" | "invalid_format";

export class ImportParseError extends Error {
  readonly reason: ImportParseErrorReason;
  constructor(reason: ImportParseErrorReason) {
    super(`Failed to parse import file: ${reason}`);
    this.reason = reason;
  }
}

const normalizeV2Item = (item: z.infer<typeof importItemV2Schema>): ImportItemInput => ({
  name: item.name,
  barcode: item.barcode,
  content_amount: item.content_amount,
  content_unit: item.content_unit,
  expiry_type: item.expiry_type,
  warranty_until: item.warranty_until,
  item_type: item.item_type,
  notes: item.notes,
  minimum_stock: item.minimum_stock,
  auto_reorder: item.auto_reorder,
  reorder_threshold: item.reorder_threshold,
  days_use_after_opening: item.days_use_after_opening,
  reorder_lead_days: item.reorder_lead_days,
  pin_x: item.pin_x,
  pin_y: item.pin_y,
  lots: item.lots,
});

const normalizeV1Item = (item: z.infer<typeof importItemV1Schema>): ImportItemInput => ({
  name: item.name,
  barcode: item.barcode,
  content_amount: item.content_amount,
  content_unit: item.content_unit,
  expiry_type: item.expiry_type,
  warranty_until: item.warranty_until,
  item_type: item.item_type,
  notes: item.notes,
  minimum_stock: item.minimum_stock,
  auto_reorder: item.auto_reorder,
  reorder_threshold: item.reorder_threshold,
  days_use_after_opening: item.days_use_after_opening,
  reorder_lead_days: item.reorder_lead_days,
  pin_x: item.pin_x,
  pin_y: item.pin_y,
  lots: [
    {
      units: item.units,
      opened_remaining: item.opened_remaining ?? null,
      unit_price: null,
      purchase_date: item.purchase_date ?? null,
      expiry_date: item.expiry_date ?? null,
      store_name: null,
      opened_at: null,
    },
  ],
});

/**
 * `itemsToJSON` が生成したバックアップ JSON をパース・検証する（#657 / #693）。
 * v2（ロット配列を持つ現行形式）を優先して試し、失敗したら旧 v1（アイテム単位の
 * 集約値のみ）として読み込む。どちらでも合わなければ不正な JSON /
 * 想定外の形式として `ImportParseError` を投げる。
 */
export const jsonToItems = (jsonText: string): ImportItemInput[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new ImportParseError("invalid_json");
  }

  const v2 = importPayloadV2Schema.safeParse(parsed);
  if (v2.success) return v2.data.items.map(normalizeV2Item);

  const v1 = importPayloadV1Schema.safeParse(parsed);
  if (v1.success) return v1.data.items.map(normalizeV1Item);

  throw new ImportParseError("invalid_format");
};

// --- Consumption / purchase history export (#381) ---

export type ExportPeriod = "30d" | "90d" | "all";

export type HistoryExportType = "consumption" | "purchase";

export interface HistoryExportRow {
  type: HistoryExportType;
  /** YYYY-MM-DD */
  date: string;
  itemName: string;
  categoryName: string;
  amount: number;
  unit: string;
  notes: string;
  /** 購入先の店舗名。消費行では常に空文字（#697）。 */
  storeName: string;
}

export interface ExportConsumptionLogInput {
  item_id: string;
  delta_amount: number;
  delta_unit: string;
  occurred_at: string;
}

export interface ExportPurchaseLotInput {
  id: string;
  /** 冷凍・解凍で分けたロットの、元の購入ロット (#1447)。 */
  origin_lot_id: string | null;
  item_id: string;
  purchased_units: number;
  purchase_date: string | null;
  store_name: string | null;
}

export interface ExportItemLookup {
  name: string;
  category_id?: string | null;
  notes?: string | null;
  content_unit?: string;
  /** 1点あたりの内容量。購入行の数量を content_unit 換算にするために使う (#1217)。 */
  content_amount?: number;
}

const resolveCategoryName = (
  item: ExportItemLookup | undefined,
  categoryMap: Map<string, string>,
): string => (item?.category_id ? (categoryMap.get(item.category_id) ?? "") : "");

/** `consumption_logs` の生データを履歴エクスポート用の行に変換する。 */
export const buildConsumptionHistoryRows = (
  logs: ExportConsumptionLogInput[],
  itemMap: Map<string, ExportItemLookup>,
  categoryMap: Map<string, string>,
): HistoryExportRow[] =>
  logs.map((log) => {
    const item = itemMap.get(log.item_id);
    return {
      type: "consumption",
      // #1052: occurred_at はtimestamptz（UTC）なので、そのままslice(0, 10)すると
      // ローカル日付（JST等）とずれる。他の日付グルーピング（purchaseHistoryView等）
      // と同じくローカルの暦日に変換する。
      date: toLocalDateKey(new Date(log.occurred_at)),
      itemName: item?.name ?? "",
      categoryName: resolveCategoryName(item, categoryMap),
      amount: log.delta_amount,
      unit: log.delta_unit,
      notes: item?.notes ?? "",
      storeName: "",
    };
  });

/** 冷凍・解凍で分けたロットを1回の購入に戻す。分けた後に購入日や店舗を編集した分は別の行に残す (#1447)。 */
const mergeSplitLots = (lots: ExportPurchaseLotInput[]): ExportPurchaseLotInput[] => {
  const merged = new Map<string, ExportPurchaseLotInput>();
  for (const lot of lots) {
    const key = JSON.stringify([lot.origin_lot_id ?? lot.id, lot.purchase_date, lot.store_name]);
    const purchased_units = (merged.get(key)?.purchased_units ?? 0) + lot.purchased_units;
    merged.set(key, { ...lot, purchased_units });
  }
  return [...merged.values()];
};

/** `item_lots` の生データを購入履歴エクスポート用の行に変換する（`purchase_date` の無いロットは除外）。 */
export const buildPurchaseHistoryRows = (
  lots: ExportPurchaseLotInput[],
  itemMap: Map<string, ExportItemLookup>,
  categoryMap: Map<string, string>,
): HistoryExportRow[] =>
  mergeSplitLots(lots)
    .filter((lot): lot is ExportPurchaseLotInput & { purchase_date: string } => !!lot.purchase_date)
    .map((lot) => {
      const item = itemMap.get(lot.item_id);
      return {
        type: "purchase",
        date: lot.purchase_date.slice(0, 10),
        itemName: item?.name ?? "",
        categoryName: resolveCategoryName(item, categoryMap),
        // #1217: 消費行は content_unit 単位の量なので、購入行も「点数 × 内容量」に揃える。
        amount: Math.round(lot.purchased_units * (item?.content_amount ?? 1) * 1e6) / 1e6,
        unit: item?.content_unit ?? "",
        notes: item?.notes ?? "",
        storeName: lot.store_name ?? "",
      };
    });

const PERIOD_DAYS: Record<Exclude<ExportPeriod, "all">, number> = {
  "30d": 30,
  "90d": 90,
};

/** 期間指定の起点日（その日を含む）を YYYY-MM-DD で返す。"all" の場合は null。 */
export const getPeriodStartDate = (
  period: ExportPeriod,
  now: () => Date = () => new Date(),
): string | null => {
  if (period === "all") return null;
  const d = now();
  d.setDate(d.getDate() - PERIOD_DAYS[period]);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** `date`（YYYY-MM-DD）が期間指定の範囲内かどうかで行をフィルタする。 */
export const filterHistoryRowsByPeriod = (
  rows: HistoryExportRow[],
  period: ExportPeriod,
  now: () => Date = () => new Date(),
): HistoryExportRow[] => {
  const startDate = getPeriodStartDate(period, now);
  if (!startDate) return rows;
  return rows.filter((row) => row.date >= startDate);
};

/** #381 で指定されたヘッダー（種別列を先頭に追加し、消費/購入を1つのCSVで扱えるようにしている）。 */
export const DEFAULT_HISTORY_CSV_HEADER = [
  "種別",
  "日付",
  "アイテム名",
  "カテゴリ",
  "数量",
  "単位",
  "メモ",
  "店舗名",
] as const;

const DEFAULT_HISTORY_TYPE_LABELS: Record<HistoryExportType, string> = {
  consumption: "消費",
  purchase: "購入",
};

export const historyRowsToCSV = (
  rows: HistoryExportRow[],
  header: string[] = [...DEFAULT_HISTORY_CSV_HEADER],
  typeLabels: Record<HistoryExportType, string> = DEFAULT_HISTORY_TYPE_LABELS,
): string => {
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const csvRows = sorted.map((row) => [
    typeLabels[row.type],
    row.date,
    row.itemName,
    row.categoryName,
    row.amount,
    row.unit,
    row.notes,
    row.storeName,
  ]);
  return buildCsv(header, csvRows);
};

// --- ICS calendar export (#1117) ---

/** RFC5545 TEXT値のエスケープ（バックスラッシュ→カンマ→セミコロン→改行の順で処理する必要がある）。 */
const escapeIcsText = (value: string): string =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;")
    .replace(/\r\n|\r|\n/g, "\\n");

/** `YYYY-MM-DD` → `YYYYMMDD`（VALUE=DATE 形式）。 */
const toIcsDate = (isoDate: string): string => isoDate.replace(/-/g, "");

/** `YYYY-MM-DD` の翌日を `YYYYMMDD` で返す（終日イベントの DTEND は排他的終了日、#1117）。 */
const toIcsDateNextDay = (isoDate: string): string => {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  const next = new Date(y, m - 1, d + 1);
  const pad2local = (n: number) => String(n).padStart(2, "0");
  return `${next.getFullYear()}${pad2local(next.getMonth() + 1)}${pad2local(next.getDate())}`;
};

const toIcsTimestamp = (date: Date): string =>
  `${date.toISOString().replace(/[-:]/g, "").split(".")[0]}Z`;

/** RFC5545 3.1 で規定される content line の折り返し上限（octet 数）。 */
const ICS_FOLD_LIMIT_OCTETS = 75;

/**
 * RFC5545 3.1 の line folding。1 content line が {@link ICS_FOLD_LIMIT_OCTETS} octet を
 * 超える場合、CRLF + 半角スペース1個で継続行に折り返す（継続行はスペース込みで上限に
 * 収める）。アイテム名は長さ制限がなく日本語（UTF-8で1文字3byte）を含み得るため、
 * `SUMMARY` 等の値が上限を超えるケースが実際に起こりうる（#1117 レビュー指摘）。
 * サロゲートペアや結合文字を壊さないよう、UTF-16コードユニットではなくコードポイント
 * （`for...of`）単位で計測・分割する。
 */
const foldIcsLine = (line: string): string => {
  const byteLength = (s: string) => new TextEncoder().encode(s).length;
  if (byteLength(line) <= ICS_FOLD_LIMIT_OCTETS) return line;

  const segments: string[] = [];
  let current = "";
  let currentBytes = 0;
  // 最初のセグメントは上限そのまま、2番目以降は継続行の先頭に足すスペース1byte分を
  // 差し引いた上限にする。
  let limit = ICS_FOLD_LIMIT_OCTETS;

  for (const ch of line) {
    const chBytes = byteLength(ch);
    if (currentBytes + chBytes > limit && current !== "") {
      segments.push(current);
      current = "";
      currentBytes = 0;
      limit = ICS_FOLD_LIMIT_OCTETS - 1;
    }
    current += ch;
    currentBytes += chBytes;
  }
  segments.push(current);

  return segments.map((segment, i) => (i === 0 ? segment : ` ${segment}`)).join("\r\n");
};

/**
 * 期限日を `.ics`（iCalendar）形式でエクスポートする（#1117）。本アプリはバックエンドを
 * 持たないため（CLAUDE.md）、完全にクライアントサイドの文字列組み立てで実装する。
 * 日用品（`kind: "daily_goods"`）は期限を持たないため対象外（`dropExpiryForDailyGoods`
 * で CSV エクスポート等と同じ扱いに揃える）。
 *
 * RFC5545 準拠のため、各 content line は {@link foldIcsLine} で折り返し、ファイル末尾も
 * 含め全 content line を CRLF で終端する（レビュー指摘: 末尾 CRLF 欠落・折り返し未実装）。
 */
export const itemsToICS = (
  items: Item[],
  categories: Pick<Category, "id" | "kind">[],
  now: () => Date = () => new Date(),
): string => {
  const categoryById: Record<string, Pick<Category, "kind"> | undefined> = Object.fromEntries(
    categories.map((c) => [c.id, { kind: c.kind }]),
  );
  const displayItems = dropExpiryForDailyGoods(items, categoryById);
  const dtstamp = toIcsTimestamp(now());

  const eventLines = displayItems
    .filter((item): item is Item & { expiry_date: string } => !!item.expiry_date)
    .flatMap((item) => [
      "BEGIN:VEVENT",
      `UID:housekeeper-expiry-${item.id}@housekeeper`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${toIcsDate(item.expiry_date)}`,
      `DTEND;VALUE=DATE:${toIcsDateNextDay(item.expiry_date)}`,
      `SUMMARY:${escapeIcsText(item.name)}`,
      "END:VEVENT",
    ]);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//housekeeper//expiry-calendar//JA",
    "CALSCALE:GREGORIAN",
    ...eventLines,
    "END:VCALENDAR",
  ];

  // 全 content line を CRLF 終端にする（末尾行も含む、RFC5545 3.1）。
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
};

// --- Download side effect (kept separate from the pure functions above) ---

const pad2 = (n: number) => String(n).padStart(2, "0");

/** ファイル名用の `base-YYYYMMDD.ext` を組み立てる純関数。 */
export const buildExportFilename = (
  base: string,
  extension: string,
  now: () => Date = () => new Date(),
): string => {
  const d = now();
  const stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
  return `${base}-${stamp}.${extension}`;
};

const REVOKE_DELAY_MS = 10_000;

/** `Blob` + `URL.createObjectURL` でファイルダウンロードを発火する。DOM 依存のためテスト対象外。 */
export const downloadTextFile = (content: string, filename: string, mimeType: string): void => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    // ダウンロード開始は非同期のため、即時 revoke すると Safari 等で失敗しうる（#1241）。
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  }
};
