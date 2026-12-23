import { afterEach, describe, expect, jest, test } from "bun:test";

import type { Item } from "@/types/item";

import {
  buildConsumptionHistoryRows,
  buildExportFilename,
  buildPurchaseHistoryRows,
  DEFAULT_HISTORY_CSV_HEADER,
  DEFAULT_ITEMS_CSV_HEADER,
  downloadTextFile,
  filterHistoryRowsByPeriod,
  getPeriodStartDate,
  type HistoryExportRow,
  historyRowsToCSV,
  ImportParseError,
  itemsToCSV,
  itemsToICS,
  itemsToJSON,
  jsonToItems,
} from "./export";

const makeItem = (overrides: Partial<Item> = {}): Item => ({
  id: "item-1",
  user_id: "user-1",
  name: "牛乳",
  barcode: null,
  category_id: null,
  storage_location_id: null,
  units: 2,
  content_amount: 1000,
  content_unit: "mL",
  opened_remaining: null,
  purchase_date: "2026-07-01",
  expiry_date: "2026-07-15",
  notes: null,
  image_path: null,
  minimum_stock: null,
  deleted_at: null,
  created_at: "2026-07-01T00:00:00Z",
  updated_at: "2026-07-01T00:00:00Z",
  ...overrides,
});

describe("itemsToCSV", () => {
  test("includes a BOM + the fixed Japanese header", () => {
    const csv = itemsToCSV([], [], []);
    expect(csv.startsWith("﻿")).toBe(true);
    const firstLine = csv.slice(1).split("\r\n")[0];
    expect(firstLine).toBe(DEFAULT_ITEMS_CSV_HEADER.join(","));
  });

  test("resolves category and location names by id", () => {
    const item = makeItem({ category_id: "cat-1", storage_location_id: "loc-1" });
    const csv = itemsToCSV(
      [item],
      [{ id: "cat-1", name: "食品" }],
      [{ id: "loc-1", name: "冷蔵庫" }],
    );
    const dataLine = csv.slice(1).split("\r\n")[1];
    expect(dataLine).toBe("牛乳,,食品,冷蔵庫,2,1000,mL,2026-07-15,2026-07-01,");
  });

  test("falls back to empty strings for missing category/location/barcode/notes", () => {
    const item = makeItem({
      category_id: null,
      storage_location_id: null,
      barcode: null,
      notes: null,
    });
    const csv = itemsToCSV([item], [], []);
    const dataLine = csv.slice(1).split("\r\n")[1];
    expect(dataLine).toBe("牛乳,,,,2,1000,mL,2026-07-15,2026-07-01,");
  });

  test("escapes fields containing commas, quotes, or newlines", () => {
    const item = makeItem({ name: '牛乳, 1L "特売"', notes: "line1\nline2" });
    const csv = itemsToCSV([item], [], []);
    const dataLine = csv.slice(1).split("\r\n")[1];
    expect(dataLine).toContain('"牛乳, 1L ""特売"""');
    expect(dataLine).toContain('"line1\nline2"');
  });

  test("a category id with no matching category resolves to an empty string", () => {
    const item = makeItem({ category_id: "missing-cat" });
    const csv = itemsToCSV([item], [], []);
    const dataLine = csv.slice(1).split("\r\n")[1];
    expect(dataLine).toBe("牛乳,,,,2,1000,mL,2026-07-15,2026-07-01,");
  });

  test("neutralizes formula-triggering leading characters to prevent CSV injection (#677)", () => {
    const item = makeItem({ name: "=HYPERLINK(evil.example)", notes: "+CMD|'/c calc'!A1" });
    const csv = itemsToCSV([item], [], []);
    const dataLine = csv.slice(1).split("\r\n")[1] ?? "";
    expect(dataLine).toContain("'=HYPERLINK(evil.example)");
    expect(dataLine).toContain("'+CMD|'/c calc'!A1");
    expect(dataLine).not.toContain(",=HYPERLINK");
  });

  test("neutralizes leading tab and carriage return (#1240)", () => {
    const csv = itemsToCSV([makeItem({ name: "\t=cmd", notes: "\r=cmd" })], [], []);
    expect(csv).toContain("'\t=cmd");
    expect(csv).toContain('"\'\r=cmd"');
  });

  test("also neutralizes '-' and '@' leading characters", () => {
    const csvMinus = itemsToCSV([makeItem({ name: "-2+3", notes: null })], [], []);
    expect(csvMinus).toContain("'-2+3");
    const csvAt = itemsToCSV([makeItem({ name: "@SUM(1,1)", notes: null })], [], []);
    expect(csvAt).toContain("'@SUM(1,1)");
  });

  test("does not alter fields that don't start with a formula-trigger character", () => {
    const item = makeItem({ name: "牛乳（1本）" });
    const csv = itemsToCSV([item], [], []);
    const dataLine = csv.slice(1).split("\r\n")[1];
    expect(dataLine).toBe("牛乳（1本）,,,,2,1000,mL,2026-07-15,2026-07-01,");
  });

  test("#953: blanks out a stale expiry_date for an item individually marked daily_goods", () => {
    const item = makeItem({ item_type: "daily_goods", category_id: null });
    const csv = itemsToCSV([item], [], []);
    const dataLine = csv.slice(1).split("\r\n")[1];
    // 期限（8列目）が空文字になり、購入日以降はそのまま残る
    expect(dataLine).toBe("牛乳,,,,2,1000,mL,,2026-07-01,");
  });

  test("#953: blanks out a stale expiry_date when the item's category was later switched to daily_goods", () => {
    const item = makeItem({ category_id: "cat-1" });
    const csv = itemsToCSV([item], [{ id: "cat-1", name: "洗剤", kind: "daily_goods" }], []);
    const dataLine = csv.slice(1).split("\r\n")[1];
    expect(dataLine).toBe("牛乳,,洗剤,,2,1000,mL,,2026-07-01,");
  });

  test("#953: still exports expiry_date for a food item (default kind, no item_type override)", () => {
    const item = makeItem({ category_id: "cat-1" });
    const csv = itemsToCSV([item], [{ id: "cat-1", name: "食品", kind: "food" }], []);
    const dataLine = csv.slice(1).split("\r\n")[1];
    expect(dataLine).toBe("牛乳,,食品,,2,1000,mL,2026-07-15,2026-07-01,");
  });
});

describe("itemsToJSON", () => {
  test("produces {exported_at, version: 2, items} with a lots array per item", () => {
    const fixedNow = () => new Date("2026-07-19T12:00:00Z");
    const item = makeItem();
    const lots = new Map([
      [
        item.id,
        [
          {
            units: 1,
            opened_remaining: null,
            unit_price: 200,
            purchase_date: "2026-07-01",
            expiry_date: "2026-08-01",
          },
          {
            units: 1,
            opened_remaining: null,
            unit_price: null,
            purchase_date: "2026-07-10",
            expiry_date: "2026-09-15",
          },
        ],
      ],
    ]);
    const json = itemsToJSON([item], lots, fixedNow);
    const parsed = JSON.parse(json) as {
      exported_at: string;
      version: number;
      items: { name: string; lots: unknown[] }[];
    };
    expect(parsed.exported_at).toBe("2026-07-19T12:00:00.000Z");
    expect(parsed.version).toBe(2);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.name).toBe(item.name);
    // #693: both lots (with distinct expiry dates) must survive the export,
    // not just the earliest one that would have won on the aggregated row.
    expect(parsed.items[0]?.lots).toEqual(lots.get(item.id));
  });

  test("falls back to the item's own aggregate as a single lot when no lots are supplied", () => {
    const item = makeItem();
    const json = itemsToJSON([item], new Map());
    const parsed = JSON.parse(json) as { items: { lots: unknown[] }[] };
    expect(parsed.items[0]?.lots).toEqual([
      {
        units: item.units,
        purchased_units: item.units,
        opened_remaining: item.opened_remaining,
        unit_price: null,
        purchase_date: item.purchase_date,
        expiry_date: item.expiry_date,
        store_name: null,
        opened_at: null,
        frozen_at: null,
        thawed_at: null,
        freeze_days: null,
        thaw_days: null,
        origin_lot_id: null,
      },
    ]);
  });

  test("keeps the warranty date and the purchased quantity of a partly used lot", () => {
    const item = makeItem({ warranty_until: "2028-01-01" });
    const lots = new Map([
      [
        item.id,
        [
          {
            units: 2,
            purchased_units: 10,
            opened_remaining: null,
            unit_price: 100,
            purchase_date: "2026-07-01",
            expiry_date: null,
            store_name: null,
            opened_at: null,
          },
        ],
      ],
    ]);
    const parsed = JSON.parse(itemsToJSON([item], lots)) as {
      items: { warranty_until: string | null; lots: { purchased_units: number }[] }[];
    };
    expect(parsed.items[0]?.warranty_until).toBe("2028-01-01");
    expect(parsed.items[0]?.lots[0]?.purchased_units).toBe(10);
  });

  test("empty items array still produces a valid payload", () => {
    const json = itemsToJSON([], new Map());
    const parsed = JSON.parse(json) as { items: unknown[] };
    expect(parsed.items).toEqual([]);
  });

  // #973: item_type / days_use_after_opening / reorder_lead_days / pin_x / pin_y
  // used to be silently dropped by itemsToJSON, so an item's individual overrides
  // (e.g. item_type diverging from its category's default kind) were lost on
  // export and silently fell back to the category default on re-import.
  test("#973: carries item_type / days_use_after_opening / reorder_lead_days / pin_x / pin_y", () => {
    const item = makeItem({
      item_type: "daily_goods",
      days_use_after_opening: 14,
      reorder_lead_days: 3,
      pin_x: 0.25,
      pin_y: 0.75,
    });
    const json = itemsToJSON([item], new Map());
    const parsed = JSON.parse(json) as {
      items: {
        item_type: string | null;
        days_use_after_opening: number | null;
        reorder_lead_days: number | null;
        pin_x: number | null;
        pin_y: number | null;
      }[];
    };
    expect(parsed.items[0]).toMatchObject({
      item_type: "daily_goods",
      days_use_after_opening: 14,
      reorder_lead_days: 3,
      pin_x: 0.25,
      pin_y: 0.75,
    });
  });

  test("#973: unset item_type / days_use_after_opening / reorder_lead_days / pin_x / pin_y become null", () => {
    const item = makeItem();
    const json = itemsToJSON([item], new Map());
    const parsed = JSON.parse(json) as {
      items: {
        item_type: string | null;
        days_use_after_opening: number | null;
        reorder_lead_days: number | null;
        pin_x: number | null;
        pin_y: number | null;
      }[];
    };
    expect(parsed.items[0]).toMatchObject({
      item_type: null,
      days_use_after_opening: null,
      reorder_lead_days: null,
      pin_x: null,
      pin_y: null,
    });
  });

  // #974: a lot's opened_at must round-trip so a restored already-opened lot
  // keeps its real open date instead of resetting to the import time.
  test("#974: carries each lot's opened_at through the fallback single-lot path", () => {
    const item = makeItem({ opened_at: "2026-07-05T00:00:00Z" });
    const json = itemsToJSON([item], new Map());
    const parsed = JSON.parse(json) as { items: { lots: { opened_at: string | null }[] }[] };
    expect(parsed.items[0]?.lots[0]?.opened_at).toBe("2026-07-05T00:00:00Z");
  });
});

describe("jsonToItems", () => {
  test("round-trips fresh, frozen, thawed and refrozen cycles without derived expiry or audit history", () => {
    const cycles = [
      { frozen_at: null, thawed_at: null, freeze_days: null, thaw_days: null },
      { frozen_at: "2026-12-18T00:00:00Z", thawed_at: null, freeze_days: 30, thaw_days: 2 },
      {
        frozen_at: "2026-12-18T00:00:00Z",
        thawed_at: "2026-12-22T09:00:00+09:00",
        freeze_days: 30,
        thaw_days: 2,
      },
      { frozen_at: "2026-12-23T00:00:00Z", thawed_at: null, freeze_days: 14, thaw_days: 1 },
    ];
    const lots = cycles.map((cycle) => ({
      units: 3,
      purchased_units: 2,
      opened_remaining: null,
      unit_price: 100,
      purchase_date: "2026-12-15",
      expiry_date: "2026-12-20",
      store_name: null,
      opened_at: null,
      ...cycle,
    }));
    const item = makeItem();
    expect(jsonToItems(itemsToJSON([item], new Map([[item.id, lots]])))[0]?.lots).toEqual(lots);
  });

  test("keeps missing freezing and origin keys absent for old v1/v2 backups", () => {
    for (const version of [1, 2]) {
      const item = { name: "Bread", content_amount: 1, content_unit: "piece" };
      const input = version === 1 ? { ...item, units: 1 } : { ...item, lots: [{ units: 1 }] };
      const lot = jsonToItems(JSON.stringify({ exported_at: "today", version, items: [input] }))[0]
        ?.lots[0];
      for (const key of ["frozen_at", "thawed_at", "freeze_days", "thaw_days", "origin_lot_id"]) {
        expect(lot).not.toHaveProperty(key);
      }
    }
  });

  test("rejects malformed freezing combinations and dates before importing any items", () => {
    const frozen = { frozen_at: "2026-12-18T00:00:00Z", freeze_days: 30, thaw_days: 2 };
    const badLots = [
      { frozen_at: "2026-12-18T00:00:00Z" },
      { thawed_at: "2026-12-19T00:00:00Z" },
      { freeze_days: 30 },
      { ...frozen, thawed_at: "2026-12-17T23:59:59Z" },
      { ...frozen, freeze_days: 0 },
      { ...frozen, freeze_days: 3651 },
      { ...frozen, thaw_days: 1.5 },
      { ...frozen, thaw_days: "2" },
      { ...frozen, frozen_at: "2026-02-30T00:00:00Z" },
      { ...frozen, frozen_at: "2026-12-18" },
      { ...frozen, frozen_at: "infinity" },
      { expiry_date: "2026-02-30" },
      { purchase_date: "yesterday" },
      { opened_at: "not a timestamp" },
      { origin_lot_id: "not a uuid" },
    ];
    for (const badLot of badLots) {
      const item = {
        name: "Bread",
        content_amount: 1,
        content_unit: "piece",
        lots: [{ units: 1 }],
      };
      expect(() =>
        jsonToItems(
          JSON.stringify({
            exported_at: "today",
            version: 2,
            items: [item, { ...item, lots: [{ units: 1, ...badLot }] }],
          }),
        ),
      ).toThrow(ImportParseError);
    }
    expect(
      jsonToItems(
        JSON.stringify({
          exported_at: "today",
          version: 2,
          items: [
            {
              name: "Bread",
              content_amount: 1,
              content_unit: "piece",
              lots: [{ units: 1, ...frozen, freeze_days: 3650, thaw_days: 1 }],
            },
          ],
        }),
      )[0]?.lots[0]?.freeze_days,
    ).toBe(3650);
  });

  test("round-trips a valid itemsToJSON (v2) payload, dropping category/location references", () => {
    const item = makeItem({
      barcode: "1234567890123",
      category_id: "cat-1",
      storage_location_id: "loc-1",
    });
    const lots = new Map([
      [
        item.id,
        [
          {
            units: 1,
            opened_remaining: null,
            unit_price: null,
            purchase_date: "2026-07-01",
            expiry_date: "2026-08-01",
          },
          {
            units: 1,
            opened_remaining: null,
            unit_price: null,
            purchase_date: "2026-07-10",
            expiry_date: "2026-09-15",
          },
        ],
      ],
    ]);
    const json = itemsToJSON([item], lots);
    const result = jsonToItems(json);
    // category_id / storage_location_id are intentionally not carried over —
    // they'd reference IDs that may not exist in the importing project (#657).
    expect(result).toEqual([
      {
        name: item.name,
        barcode: item.barcode,
        content_amount: item.content_amount,
        content_unit: item.content_unit,
        expiry_type: null,
        warranty_until: null,
        item_type: null,
        notes: item.notes,
        minimum_stock: item.minimum_stock,
        auto_reorder: false,
        reorder_threshold: null,
        days_use_after_opening: null,
        reorder_lead_days: null,
        pin_x: null,
        pin_y: null,
        lots: lots.get(item.id),
      },
    ]);
  });

  test("round-trips expiry_type (#746)", () => {
    const item = makeItem({ expiry_type: "best_before" });
    const json = itemsToJSON([item], new Map());
    const result = jsonToItems(json);
    expect(result[0]?.expiry_type).toBe("best_before");
  });

  // #973: an item's individual overrides used to fall silently back to the
  // category default (item_type) or be dropped (days_use_after_opening /
  // reorder_lead_days / pin_x / pin_y) after a round trip through the backup.
  test("round-trips item_type / days_use_after_opening / reorder_lead_days / pin_x / pin_y (#973)", () => {
    const item = makeItem({
      item_type: "daily_goods",
      days_use_after_opening: 14,
      reorder_lead_days: 3,
      pin_x: 0.25,
      pin_y: 0.75,
    });
    const json = itemsToJSON([item], new Map());
    const result = jsonToItems(json);
    expect(result[0]).toMatchObject({
      item_type: "daily_goods",
      days_use_after_opening: 14,
      reorder_lead_days: 3,
      pin_x: 0.25,
      pin_y: 0.75,
    });
  });

  // #974: an already-opened lot's opened_at must survive the round trip so the
  // opened-alert threshold keeps counting from the real open date, not the
  // import time.
  test("round-trips a lot's opened_at (#974)", () => {
    const item = makeItem();
    const lots = new Map([
      [
        item.id,
        [
          {
            units: 1,
            opened_remaining: 300,
            unit_price: null,
            purchase_date: "2026-07-01",
            expiry_date: "2026-08-01",
            store_name: null,
            opened_at: "2026-07-10T00:00:00Z",
          },
        ],
      ],
    ]);
    const json = itemsToJSON([item], lots);
    const result = jsonToItems(json);
    expect(result[0]?.lots[0]?.opened_at).toBe("2026-07-10T00:00:00Z");
  });

  test("parses warranty_until and purchased_units in new v2 backups (#1435)", () => {
    const payload = {
      exported_at: "2026-12-23T00:00:00Z",
      version: 2,
      items: [
        {
          name: "電気ケトル",
          barcode: "4901435000001",
          content_amount: 1,
          content_unit: "台",
          expiry_type: null,
          warranty_until: "2028-03-31",
          item_type: "daily_goods",
          notes: null,
          minimum_stock: null,
          auto_reorder: false,
          reorder_threshold: null,
          lots: [
            {
              units: 2,
              purchased_units: 10,
              opened_remaining: null,
              unit_price: 5000,
              purchase_date: "2026-04-01",
              expiry_date: null,
              store_name: null,
              opened_at: null,
            },
          ],
        },
      ],
    };

    const result = jsonToItems(JSON.stringify(payload));
    expect(result[0]?.warranty_until).toBe("2028-03-31");
    expect(result[0]?.lots[0]?.units).toBe(2);
    expect(result[0]?.lots[0]?.purchased_units).toBe(10);
  });

  test("keeps warranty_until and purchased_units undefined for legacy v2 backups without those keys (#1435)", () => {
    const payload = {
      exported_at: "2026-10-01T00:00:00Z",
      version: 2,
      items: [
        {
          name: "電気ケトル",
          barcode: "4901435000001",
          content_amount: 1,
          content_unit: "台",
          lots: [{ units: 2 }],
        },
      ],
    };

    const result = jsonToItems(JSON.stringify(payload));
    expect(result[0]?.warranty_until).toBeUndefined();
    expect(result[0]?.lots[0]?.purchased_units).toBeUndefined();
  });

  test("rejects negative or non-integer purchased_units and invalid warranty_until (#1435)", () => {
    const makePayload = (
      itemOverrides: Record<string, unknown>,
      lotOverrides: Record<string, unknown>,
    ) =>
      JSON.stringify({
        exported_at: "2026-12-23T00:00:00Z",
        version: 2,
        items: [
          {
            name: "電気ケトル",
            content_amount: 1,
            content_unit: "台",
            ...itemOverrides,
            lots: [{ units: 3, ...lotOverrides }],
          },
        ],
      });

    expect(() => jsonToItems(makePayload({}, { purchased_units: -1 }))).toThrow(ImportParseError);
    expect(() => jsonToItems(makePayload({}, { purchased_units: "3" }))).toThrow(ImportParseError);
    // 残量を編集で増やしたロット（purchased_units < units）は正規の状態なので復元できる
    expect(jsonToItems(makePayload({}, { purchased_units: 2 }))[0]?.lots[0]?.purchased_units).toBe(
      2,
    );
    expect(() => jsonToItems(makePayload({}, { purchased_units: 3.5 }))).toThrow(ImportParseError);
    expect(() => jsonToItems(makePayload({ warranty_until: "2028/03/31" }, {}))).toThrow(
      ImportParseError,
    );
  });

  test("reads an old v1 (aggregate-only) backup, synthesizing a single lot", () => {
    const payload = {
      exported_at: "2026-07-19T00:00:00Z",
      version: 1,
      items: [
        {
          name: "牛乳",
          barcode: "123",
          units: 2,
          content_amount: 1000,
          content_unit: "mL",
          opened_remaining: null,
          purchase_date: "2026-07-01",
          expiry_date: "2026-07-15",
          notes: null,
          minimum_stock: null,
        },
      ],
    };
    const result = jsonToItems(JSON.stringify(payload));
    expect(result).toEqual([
      {
        name: "牛乳",
        barcode: "123",
        content_amount: 1000,
        content_unit: "mL",
        expiry_type: undefined,
        warranty_until: undefined,
        item_type: undefined,
        notes: null,
        minimum_stock: null,
        auto_reorder: undefined,
        reorder_threshold: undefined,
        days_use_after_opening: undefined,
        reorder_lead_days: undefined,
        pin_x: undefined,
        pin_y: undefined,
        lots: [
          {
            units: 2,
            opened_remaining: null,
            unit_price: null,
            purchase_date: "2026-07-01",
            expiry_date: "2026-07-15",
            store_name: null,
            opened_at: null,
          },
        ],
      },
    ]);
  });

  test("throws ImportParseError('invalid_json') for text that isn't JSON", () => {
    expect(() => jsonToItems("not json")).toThrow(ImportParseError);
    try {
      jsonToItems("not json");
    } catch (err) {
      expect(err).toBeInstanceOf(ImportParseError);
      expect((err as ImportParseError).reason).toBe("invalid_json");
    }
  });

  test("throws ImportParseError('invalid_format') for valid JSON in the wrong shape", () => {
    expect(() => jsonToItems(JSON.stringify({ foo: "bar" }))).toThrow(ImportParseError);
    try {
      jsonToItems(JSON.stringify({ version: 2, items: [] }));
    } catch (err) {
      expect(err).toBeInstanceOf(ImportParseError);
      expect((err as ImportParseError).reason).toBe("invalid_format");
    }
  });

  test("rejects an item missing a required field", () => {
    const payload = { exported_at: "2026-07-19T00:00:00Z", version: 1, items: [{ name: "" }] };
    expect(() => jsonToItems(JSON.stringify(payload))).toThrow(ImportParseError);
  });

  // #1092: opened_remaining must not exceed content_amount
  // (docs/specs/features/inventory.md "バリデーション"). A hand-edited or
  // corrupted backup file must not be able to smuggle in an inconsistent lot.
  test("rejects a v2 lot whose opened_remaining exceeds the item's content_amount", () => {
    const payload = {
      exported_at: "2026-07-19T00:00:00Z",
      version: 2,
      items: [
        {
          name: "牛乳",
          barcode: null,
          content_amount: 1000,
          content_unit: "mL",
          expiry_type: null,
          item_type: null,
          notes: null,
          minimum_stock: null,
          auto_reorder: false,
          reorder_threshold: null,
          days_use_after_opening: null,
          reorder_lead_days: null,
          pin_x: null,
          pin_y: null,
          lots: [
            {
              units: 1,
              opened_remaining: 1500,
              unit_price: null,
              purchase_date: null,
              expiry_date: null,
              store_name: null,
              opened_at: null,
            },
          ],
        },
      ],
    };
    expect(() => jsonToItems(JSON.stringify(payload))).toThrow(ImportParseError);
    try {
      jsonToItems(JSON.stringify(payload));
    } catch (err) {
      expect(err).toBeInstanceOf(ImportParseError);
      expect((err as ImportParseError).reason).toBe("invalid_format");
    }
  });

  test("rejects a v1 item whose opened_remaining exceeds content_amount", () => {
    const payload = {
      exported_at: "2026-07-19T00:00:00Z",
      version: 1,
      items: [
        {
          name: "牛乳",
          barcode: null,
          units: 1,
          content_amount: 1000,
          content_unit: "mL",
          opened_remaining: 1500,
          purchase_date: null,
          expiry_date: null,
          notes: null,
          minimum_stock: null,
        },
      ],
    };
    expect(() => jsonToItems(JSON.stringify(payload))).toThrow(ImportParseError);
  });

  test("accepts opened_remaining exactly equal to content_amount (boundary)", () => {
    const payload = {
      exported_at: "2026-07-19T00:00:00Z",
      version: 1,
      items: [
        {
          name: "牛乳",
          barcode: null,
          units: 1,
          content_amount: 1000,
          content_unit: "mL",
          opened_remaining: 1000,
          purchase_date: null,
          expiry_date: null,
          notes: null,
          minimum_stock: null,
        },
      ],
    };
    const result = jsonToItems(JSON.stringify(payload));
    expect(result[0]?.lots[0]?.opened_remaining).toBe(1000);
  });
});

describe("buildConsumptionHistoryRows", () => {
  test("resolves item name, category name, and notes via lookup maps", () => {
    const rows = buildConsumptionHistoryRows(
      [
        {
          item_id: "item-1",
          delta_amount: 300,
          delta_unit: "mL",
          occurred_at: "2026-07-10T03:00:00Z",
        },
      ],
      new Map([["item-1", { name: "牛乳", category_id: "cat-1", notes: "毎朝飲む" }]]),
      new Map([["cat-1", "食品"]]),
    );
    expect(rows).toEqual([
      {
        type: "consumption",
        date: "2026-07-10",
        itemName: "牛乳",
        categoryName: "食品",
        amount: 300,
        unit: "mL",
        notes: "毎朝飲む",
        storeName: "",
      },
    ]);
  });

  test("unknown item_id resolves to empty strings instead of throwing", () => {
    const rows = buildConsumptionHistoryRows(
      [
        {
          item_id: "missing",
          delta_amount: 1,
          delta_unit: "個",
          occurred_at: "2026-07-10T00:00:00Z",
        },
      ],
      new Map(),
      new Map(),
    );
    expect(rows[0]?.itemName).toBe("");
    expect(rows[0]?.categoryName).toBe("");
  });

  // Regression test for #1052: `occurred_at` is a `timestamptz` (UTC), so
  // naively slicing its ISO string (`.slice(0, 10)`) yields the *UTC*
  // calendar date instead of the date the user actually experienced in
  // their local timezone. The fix reads it back via `toLocalDateKey` (local
  // getFullYear/getMonth/getDate), matching how `purchaseHistoryView.ts` and
  // `WeeklyMealPlanner.tsx` already group by local day.
  //
  // Note: as documented in stats.test.ts (#710), mutating `process.env.TZ`
  // at test time is unsafe under Bun/JavaScriptCore (the resolved timezone
  // is cached process-wide and never reverts), so this can't assert the
  // actual day-shift under a non-UTC host here. It instead pins the
  // function to `toLocalDateKey`-based (local-getter) date derivation
  // rather than a raw UTC string slice, so a regression back to
  // `.slice(0, 10)` — the exact bug this test guards against — would show
  // up the moment this suite runs under a non-UTC TZ (e.g. in CI/local
  // dev configured for JST).
  test("consumption date is derived from local calendar getters, not a raw UTC string slice", () => {
    const rows = buildConsumptionHistoryRows(
      [
        {
          item_id: "item-1",
          delta_amount: 1,
          delta_unit: "個",
          occurred_at: "2026-07-10T23:30:00Z",
        },
      ],
      new Map(),
      new Map(),
    );
    const expected = new Date("2026-07-10T23:30:00Z");
    const y = expected.getFullYear();
    const m = String(expected.getMonth() + 1).padStart(2, "0");
    const d = String(expected.getDate()).padStart(2, "0");
    expect(rows[0]?.date).toBe(`${y}-${m}-${d}`);
  });
});

describe("buildPurchaseHistoryRows", () => {
  test("maps lots using the immutable purchased quantity", () => {
    const rows = buildPurchaseHistoryRows(
      [
        {
          id: "lot-1",
          origin_lot_id: null,
          item_id: "item-1",
          purchased_units: 3,
          purchase_date: "2026-07-05",
          store_name: "○○スーパー",
        },
      ],
      new Map([
        ["item-1", { name: "卵", category_id: "cat-2", content_unit: "個", content_amount: 1 }],
      ]),
      new Map([["cat-2", "食品"]]),
    );
    expect(rows).toEqual([
      {
        type: "purchase",
        date: "2026-07-05",
        itemName: "卵",
        categoryName: "食品",
        amount: 3,
        unit: "個",
        notes: "",
        storeName: "○○スーパー",
      },
    ]);
  });

  test("購入点数を内容量(content_unit)換算した数量にする (#1217)", () => {
    const rows = buildPurchaseHistoryRows(
      [
        {
          id: "lot-1",
          origin_lot_id: null,
          item_id: "item-1",
          purchased_units: 2,
          purchase_date: "2026-07-05",
          store_name: null,
        },
      ],
      new Map([["item-1", { name: "牛乳", content_unit: "mL", content_amount: 500 }]]),
      new Map(),
    );
    expect(rows[0]).toMatchObject({ amount: 1000, unit: "mL" });
  });

  test("小数の内容量でも浮動小数点誤差が出ない (#1217)", () => {
    const rows = buildPurchaseHistoryRows(
      [
        {
          id: "lot-1",
          origin_lot_id: null,
          item_id: "item-1",
          purchased_units: 3,
          purchase_date: "2026-07-05",
          store_name: null,
        },
      ],
      new Map([["item-1", { name: "油", content_unit: "L", content_amount: 0.1 }]]),
      new Map(),
    );
    expect(rows[0]?.amount).toBe(0.3);
  });

  test("store_name が null のとき空文字にする", () => {
    const rows = buildPurchaseHistoryRows(
      [
        {
          id: "lot-1",
          origin_lot_id: null,
          item_id: "item-1",
          purchased_units: 1,
          purchase_date: "2026-07-05",
          store_name: null,
        },
      ],
      new Map(),
      new Map(),
    );
    expect(rows[0]?.storeName).toBe("");
  });

  test("excludes lots without a purchase_date", () => {
    const rows = buildPurchaseHistoryRows(
      [
        {
          id: "lot-1",
          origin_lot_id: null,
          item_id: "item-1",
          purchased_units: 1,
          purchase_date: null,
          store_name: null,
        },
      ],
      new Map(),
      new Map(),
    );
    expect(rows).toEqual([]);
  });

  test("冷凍で分けたロットは1回の購入として1行にまとめ、編集で変わった分は残す (#1447)", () => {
    const lot = {
      id: "a",
      origin_lot_id: null,
      item_id: "item-1",
      purchased_units: 3,
      purchase_date: "2026-07-05",
      store_name: "A",
    };
    const rows = buildPurchaseHistoryRows(
      [
        lot,
        { ...lot, id: "b", origin_lot_id: "a", purchased_units: 2 },
        { ...lot, id: "c", origin_lot_id: "a", purchased_units: 1, store_name: "B" },
        { ...lot, id: "d", purchased_units: 4 },
      ],
      new Map(),
      new Map(),
    );
    expect(rows.map((row) => [row.storeName, row.amount])).toEqual([
      ["A", 5],
      ["B", 1],
      ["A", 4],
    ]);
  });
});

describe("getPeriodStartDate", () => {
  const fixedNow = () => new Date(2026, 6, 19); // 2026-07-19 local

  test("30d subtracts 30 days", () => {
    expect(getPeriodStartDate("30d", fixedNow)).toBe("2026-06-19");
  });

  test("90d subtracts 90 days", () => {
    expect(getPeriodStartDate("90d", fixedNow)).toBe("2026-04-20");
  });

  test("all returns null", () => {
    expect(getPeriodStartDate("all", fixedNow)).toBeNull();
  });
});

describe("filterHistoryRowsByPeriod", () => {
  const fixedNow = () => new Date(2026, 6, 19); // 2026-07-19 local
  const rows: HistoryExportRow[] = [
    {
      type: "consumption",
      date: "2026-07-18",
      itemName: "a",
      categoryName: "",
      amount: 1,
      unit: "個",
      notes: "",
      storeName: "",
    },
    {
      type: "consumption",
      date: "2026-05-01",
      itemName: "b",
      categoryName: "",
      amount: 1,
      unit: "個",
      notes: "",
      storeName: "",
    },
    {
      type: "purchase",
      date: "2025-01-01",
      itemName: "c",
      categoryName: "",
      amount: 1,
      unit: "個",
      notes: "",
      storeName: "",
    },
  ];

  test("30d keeps only rows within the last 30 days (inclusive)", () => {
    const result = filterHistoryRowsByPeriod(rows, "30d", fixedNow);
    expect(result.map((r) => r.itemName)).toEqual(["a"]);
  });

  test("90d keeps rows within the last 90 days", () => {
    const result = filterHistoryRowsByPeriod(rows, "90d", fixedNow);
    expect(result.map((r) => r.itemName)).toEqual(["a", "b"]);
  });

  test("all keeps every row unfiltered", () => {
    const result = filterHistoryRowsByPeriod(rows, "all", fixedNow);
    expect(result).toHaveLength(3);
  });
});

describe("historyRowsToCSV", () => {
  test("includes a BOM + the fixed Japanese header with 種別 first", () => {
    const csv = historyRowsToCSV([]);
    expect(csv.startsWith("﻿")).toBe(true);
    const firstLine = csv.slice(1).split("\r\n")[0];
    expect(firstLine).toBe(DEFAULT_HISTORY_CSV_HEADER.join(","));
  });

  test("sorts rows by date descending", () => {
    const rows: HistoryExportRow[] = [
      {
        type: "consumption",
        date: "2026-01-01",
        itemName: "old",
        categoryName: "",
        amount: 1,
        unit: "個",
        notes: "",
        storeName: "",
      },
      {
        type: "purchase",
        date: "2026-06-01",
        itemName: "new",
        categoryName: "",
        amount: 1,
        unit: "個",
        notes: "",
        storeName: "",
      },
    ];
    const csv = historyRowsToCSV(rows);
    const lines = csv.slice(1).split("\r\n").slice(1);
    expect(lines[0]).toContain("new");
    expect(lines[1]).toContain("old");
  });

  test("translates type to the default Japanese labels", () => {
    const rows: HistoryExportRow[] = [
      {
        type: "consumption",
        date: "2026-01-01",
        itemName: "x",
        categoryName: "",
        amount: 1,
        unit: "個",
        notes: "",
        storeName: "",
      },
      {
        type: "purchase",
        date: "2026-01-02",
        itemName: "y",
        categoryName: "",
        amount: 1,
        unit: "個",
        notes: "",
        storeName: "",
      },
    ];
    const csv = historyRowsToCSV(rows);
    const lines = csv.slice(1).split("\r\n").slice(1);
    expect(lines[0]?.startsWith("購入,")).toBe(true);
    expect(lines[1]?.startsWith("消費,")).toBe(true);
  });
});

describe("buildExportFilename", () => {
  test("formats base-YYYYMMDD.ext", () => {
    const fixedNow = () => new Date(2026, 6, 9); // 2026-07-09 local
    expect(buildExportFilename("items", "csv", fixedNow)).toBe("items-20260709.csv");
  });
});

describe("itemsToICS", () => {
  const fixedNow = () => new Date(2026, 6, 9, 12, 0, 0); // 2026-07-09 12:00 local

  test("wraps events in a VCALENDAR with the RFC5545 required properties", () => {
    const ics = itemsToICS([], [], fixedNow);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("VERSION:2.0");
    // RFC5545 3.1: every content line, including the last one, ends in CRLF.
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  test("emits one all-day VEVENT per item with an expiry date", () => {
    const item = makeItem({ id: "item-1", name: "牛乳", expiry_date: "2026-07-15" });
    const ics = itemsToICS([item], [], fixedNow);
    expect(ics).toContain("BEGIN:VEVENT");
    expect(ics).toContain("UID:housekeeper-expiry-item-1@housekeeper");
    expect(ics).toContain("DTSTART;VALUE=DATE:20260715");
    // DTEND is the exclusive end date for an all-day event (the next day).
    expect(ics).toContain("DTEND;VALUE=DATE:20260716");
    expect(ics).toContain("SUMMARY:牛乳");
    expect(ics).toContain("END:VEVENT");
  });

  test("skips items without an expiry date", () => {
    const item = makeItem({ expiry_date: null });
    const ics = itemsToICS([item], [], fixedNow);
    expect(ics).not.toContain("BEGIN:VEVENT");
  });

  test("excludes daily goods even if expiry_date is still set on the row (#953)", () => {
    const item = makeItem({
      category_id: "cat-1",
      item_type: null,
      expiry_date: "2026-07-15",
    });
    const ics = itemsToICS([item], [{ id: "cat-1", kind: "daily_goods" }], fixedNow);
    expect(ics).not.toContain("BEGIN:VEVENT");
  });

  test("escapes commas, semicolons, backslashes, and newlines in SUMMARY", () => {
    const item = makeItem({ name: "牛乳; 1L, 特売\\品\nメモ", expiry_date: "2026-07-15" });
    const ics = itemsToICS([item], [], fixedNow);
    expect(ics).toContain("SUMMARY:牛乳\\; 1L\\, 特売\\\\品\\nメモ");
  });

  test("DTSTAMP reflects the injected now() as a UTC basic-format timestamp", () => {
    const ics = itemsToICS(
      [makeItem({ expiry_date: "2026-07-15" })],
      [],
      () => new Date("2026-07-09T03:04:05.000Z"),
    );
    expect(ics).toContain("DTSTAMP:20260709T030405Z");
  });

  test("emits one VEVENT with its own UID per item, skipping items without an expiry date", () => {
    const items = [
      makeItem({ id: "item-1", name: "牛乳", expiry_date: "2026-07-15" }),
      makeItem({ id: "item-2", name: "卵", expiry_date: "2026-07-20" }),
      makeItem({ id: "item-3", name: "米", expiry_date: null }),
    ];
    const ics = itemsToICS(items, [], fixedNow);

    const veventCount = (ics.match(/BEGIN:VEVENT/g) ?? []).length;
    expect(veventCount).toBe(2);
    expect(ics).toContain("UID:housekeeper-expiry-item-1@housekeeper");
    expect(ics).toContain("UID:housekeeper-expiry-item-2@housekeeper");
    expect(ics).not.toContain("UID:housekeeper-expiry-item-3@housekeeper");
    expect(ics).toContain("SUMMARY:牛乳");
    expect(ics).toContain("SUMMARY:卵");
  });

  test("folds long/multibyte SUMMARY lines at 75 octets per RFC5545 3.1", () => {
    const longName = "きゅうり".repeat(20);
    const item = makeItem({ name: longName, expiry_date: "2026-07-15" });
    const ics = itemsToICS([item], [], fixedNow);

    const encoder = new TextEncoder();
    const physicalLines = ics.split("\r\n");
    for (const line of physicalLines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }

    const summaryLineIndex = physicalLines.findIndex((line) => line.startsWith("SUMMARY:"));
    expect(summaryLineIndex).toBeGreaterThanOrEqual(0);
    // The SUMMARY property must have wrapped onto a folded continuation line
    // (a single leading space, per RFC5545 3.1).
    expect(physicalLines[summaryLineIndex + 1]?.startsWith(" ")).toBe(true);

    // Unfolding (removing CRLF immediately followed by a single space) must
    // reconstruct the original, unescaped-boundary content exactly.
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain(`SUMMARY:${longName}`);
  });
});

describe("itemsToICS control characters (#1240)", () => {
  test("escapes CR and CRLF in SUMMARY as \\n", () => {
    const item = makeItem({ name: "a\r\nb\rc", expiry_date: "2026-07-15" });
    const ics = itemsToICS([item], [], () => new Date(2026, 6, 9));
    expect(ics).toContain("SUMMARY:a\\nb\\nc");
  });
});

describe("downloadTextFile (#1241)", () => {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  afterEach(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    jest.useRealTimers();
  });

  test("revokes the object URL only after a delay", () => {
    jest.useFakeTimers();
    const revoke = jest.fn();
    URL.createObjectURL = () => "blob:test";
    URL.revokeObjectURL = revoke;
    const anchor = { click: jest.fn(), href: "", download: "" };
    const doc = globalThis.document;
    globalThis.document = {
      createElement: () => anchor,
      body: { appendChild: jest.fn(), removeChild: jest.fn() },
    } as unknown as Document;
    try {
      downloadTextFile("x", "a.csv", "text/csv");
      expect(anchor.click).toHaveBeenCalled();
      expect(revoke).not.toHaveBeenCalled();
      jest.advanceTimersByTime(10_000);
      expect(revoke).toHaveBeenCalledWith("blob:test");
    } finally {
      globalThis.document = doc;
    }
  });
});
