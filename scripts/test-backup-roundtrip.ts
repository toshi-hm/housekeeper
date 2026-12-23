/// <reference lib="dom" />
/** Run against the disposable local Supabase stack in the pgTAP CI job. */
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";

import { buildPurchaseHistoryRows, itemsToJSON, jsonToItems } from "../src/lib/export";
import type { Database, Json } from "../src/types/supabase";
import type { Item } from "../src/types/item";

const url = process.env.API_URL;
const anonKey = process.env.ANON_KEY;
const serviceKey = process.env.SERVICE_ROLE_KEY;
assert(url && anonKey && serviceKey, "Use supabase status -o env to provide local credentials");
assert(["127.0.0.1", "localhost"].includes(new URL(url).hostname), "Local test DB only");
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient<Database>(url, serviceKey, options);
const client = createClient<Database>(url, anonKey, options);
const other = createClient<Database>(url, anonKey, options);
const users: string[] = [];
const must = <T extends { data: unknown; error: { message: string } | null }>(
  result: T,
): NonNullable<T["data"]> => {
  assert.equal(result.error, null, result.error?.message ?? "Unexpected DB error");
  assert(result.data !== null);
  return result.data as NonNullable<T["data"]>;
};
const snapshot = async () => {
  const items = must(await client.from("items").select("*").is("deleted_at", null));
  const lots = must(await client.from("item_lots").select("*").order("purchase_date"));
  const events = must(await client.from("lot_freezing_events").select("*").order("id"));
  return { items, lots, events };
};
const restore = async (json: string, strategy: "overwrite" | "duplicate", target = client) =>
  must(
    await target.rpc("import_items_batch", {
      p_items: jsonToItems(json) as unknown as Json,
      p_duplicate_strategy: strategy,
    }),
  );

try {
  for (const target of [client, other]) {
    const email = `backup-${crypto.randomUUID()}@example.com`;
    const password = `Test-${crypto.randomUUID()}-aA1!`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    assert.equal(created.error, null);
    assert(created.data.user);
    users.push(created.data.user.id);
    const signed = await target.auth.signInWithPassword({ email, password });
    assert.equal(signed.error, null);
  }
  must(
    await client.rpc("import_items_batch", {
      p_duplicate_strategy: "skip",
      p_items: [
        {
          name: "Backup bread",
          barcode: "backup-roundtrip",
          content_amount: 1,
          content_unit: "piece",
          warranty_until: "2030-12-31",
          lots: [0, 1, 2, 3].map((index) => ({
            units: 6,
            purchased_units: 4,
            unit_price: 100,
            purchase_date: `2026-12-${10 + index}`,
            expiry_date: "2026-12-20",
          })),
        },
      ],
    }),
  );
  const initial = await snapshot();
  const change = async (id: string, action: "frozen" | "thawed") => {
    const lot = must(await client.from("item_lots").select("*").eq("id", id).single());
    return must(
      await client.rpc("set_lot_freezing", {
        p_lot_id: id,
        p_action: action,
        p_expected_updated_at: lot.updated_at,
        p_freeze_days: 30,
        p_thaw_days: 2,
      }),
    );
  };
  const frozen = initial.lots[1];
  const thawed = initial.lots[2];
  const refrozen = initial.lots[3];
  assert(frozen && thawed && refrozen);
  await change(frozen.id, "frozen");
  await change(thawed.id, "frozen");
  await change(thawed.id, "thawed");
  await change(refrozen.id, "frozen");
  await change(refrozen.id, "thawed");
  await change(refrozen.id, "frozen");
  const current = must(await client.from("item_lots").select("*").eq("id", frozen.id).single());
  must(
    await client.rpc("set_partial_lot_freezing", {
      p_lot_id: frozen.id,
      p_action: "thawed",
      p_expected_updated_at: current.updated_at,
      p_freeze_days: 30,
      p_thaw_days: 2,
      p_units: 2,
    }),
  );
  const before = await snapshot();
  const byItem = new Map(
    before.items.map((item) => [item.id, before.lots.filter((lot) => lot.item_id === item.id)]),
  );
  // The DB stores enums as text; export only needs these established Item fields.
  const exportItems: Item[] = before.items.map((item) => ({
    id: item.id,
    user_id: item.user_id,
    name: item.name,
    barcode: item.barcode,
    content_amount: item.content_amount,
    content_unit: item.content_unit,
    units: item.units,
    warranty_until: item.warranty_until,
    created_at: item.created_at ?? "",
    updated_at: item.updated_at ?? "",
  }));
  const backup = itemsToJSON(exportItems, byItem);
  const parsed = jsonToItems(backup);
  assert.equal(parsed[0]?.lots.length, 5);
  const state = (lots: typeof before.lots) =>
    lots
      .map((lot) => ({
        id: lot.id,
        origin_lot_id: lot.origin_lot_id,
        units: lot.units,
        purchased_units: lot.purchased_units,
        expiry_date: lot.expiry_date,
        effective_expiry_date: lot.effective_expiry_date,
        frozen_at: lot.frozen_at,
        thawed_at: lot.thawed_at,
        freeze_days: lot.freeze_days,
        thaw_days: lot.thaw_days,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  const purchaseRows = (lots: typeof before.lots) =>
    buildPurchaseHistoryRows(lots, new Map(), new Map());
  const rescuedCount = (events: typeof before.events) =>
    new Set(
      events
        .filter((event) => event.action === "frozen")
        .map((event) => event.origin_lot_id ?? event.lot_id),
    ).size;
  assert.equal(purchaseRows(before.lots).length, 4, "five split lots represent four purchases");
  assert.equal(
    before.lots.reduce((sum, lot) => sum + lot.purchased_units, 0),
    16,
  );
  assert.equal(
    before.lots.reduce((sum, lot) => sum + (lot.unit_price ?? 0) * lot.purchased_units, 0),
    1600,
  );
  assert.equal(rescuedCount(before.events), 3);
  for (let pass = 0; pass < 2; pass += 1) {
    await restore(backup, "overwrite");
    const after = await snapshot();
    assert.deepEqual(state(after.lots), state(before.lots));
    assert.deepEqual(after.events, before.events, "overwrite adds no fabricated audit events");
    assert.equal(rescuedCount(after.events), 3);
    assert.equal(after.items[0]?.expiry_date, before.items[0]?.expiry_date);
    assert.equal(after.items[0]?.frozen_lot_count, before.items[0]?.frozen_lot_count);
    assert.equal(after.items[0]?.warranty_until, "2030-12-31");
    assert.deepEqual(purchaseRows(after.lots), purchaseRows(before.lots));
  }
  const splitChild = before.lots.find((lot) => lot.origin_lot_id && lot.thawed_at);
  assert(splitChild);
  await change(splitChild.id, "frozen");
  assert.equal(
    rescuedCount((await snapshot()).events),
    3,
    "refreezing a restored sibling is still one rescued purchase",
  );
  // A new household receives state and purchase groups, never foreign IDs or audit history.
  await restore(backup, "duplicate", other);
  const copies = must(await other.from("item_lots").select("*").order("purchase_date"));
  const originalIds = new Set(before.lots.map((lot) => lot.id));
  for (const lot of copies) {
    assert(!originalIds.has(lot.id));
    assert(!lot.origin_lot_id || !originalIds.has(lot.origin_lot_id));
    const source = before.lots.find(
      (candidate) => candidate.purchase_date === lot.purchase_date && candidate.units === lot.units,
    );
    assert(source);
    for (const key of [
      "frozen_at",
      "thawed_at",
      "freeze_days",
      "thaw_days",
      "expiry_date",
      "effective_expiry_date",
      "purchased_units",
    ] as const) {
      assert.equal(lot[key], source[key]);
    }
  }
  assert.deepEqual(purchaseRows(copies), purchaseRows(before.lots));
  assert.equal(must(await other.from("lot_freezing_events").select("*")).length, 0);
  const splitCopies = copies.filter((lot) => lot.purchase_date === frozen.purchase_date);
  assert.equal(splitCopies.length, 2);
  const root = splitCopies.find((lot) => !lot.origin_lot_id);
  assert(root);
  assert.equal(splitCopies.find((lot) => lot.origin_lot_id)?.origin_lot_id, root.id);
  // Missing source root: siblings still share a fresh opaque purchase ID.
  const orphanOrigin = crypto.randomUUID();
  const orphanLots = splitCopies.map((lot) => ({ ...lot, origin_lot_id: orphanOrigin }));
  const orphanBackup = itemsToJSON(exportItems, new Map([[exportItems[0]!.id, orphanLots]]));
  await restore(orphanBackup, "duplicate", other);
  const orphanItems = must(await other.from("items").select("*").order("created_at"));
  const orphanItem = orphanItems.at(-1);
  assert(orphanItem);
  const orphans = must(await other.from("item_lots").select("*").eq("item_id", orphanItem.id));
  assert.equal(new Set(orphans.map((lot) => lot.origin_lot_id)).size, 1);
  assert(orphans[0]?.origin_lot_id && orphans[0].origin_lot_id !== orphanOrigin);

  // A missing source ID must not consume B/C before their explicit entries arrive.
  const identityId = must(
    await client.rpc("import_items_batch", {
      p_duplicate_strategy: "duplicate",
      p_items: [
        {
          name: "Identity",
          barcode: "identity-roundtrip",
          content_amount: 1,
          content_unit: "piece",
          lots: [2, 3].map((units) => ({
            units,
            purchased_units: units,
            unit_price: 100,
            purchase_date: "2026-12-15",
            expiry_date: "2026-12-20",
          })),
        },
      ],
    }),
  )[0]?.item_id;
  assert(identityId);
  const identityLots = must(
    await client.from("item_lots").select("*").eq("item_id", identityId).order("units"),
  );
  for (const lot of identityLots) await change(lot.id, "frozen");
  assert(identityLots[1]);
  await change(identityLots[1].id, "thawed");
  const known = must(
    await client.from("item_lots").select("*").eq("item_id", identityId).order("units"),
  );
  const knownIds = known.map((lot) => lot.id);
  const knownEvents = must(
    await client.from("lot_freezing_events").select("*").in("lot_id", knownIds).order("id"),
  );
  const restoredNew = {
    ...known[0]!,
    id: crypto.randomUUID(),
    units: 1,
    purchased_units: 1,
    frozen_at: null,
    thawed_at: null,
    freeze_days: null,
    thaw_days: null,
  };
  const identityItem = {
    ...exportItems[0]!,
    id: identityId,
    name: "Identity",
    barcode: "identity-roundtrip",
  };
  const entries = [restoredNew, ...known];
  for (const order of [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ]) {
    const ordered = order.map((index) => {
      const lot = entries[index];
      assert(lot);
      return lot;
    });
    await restore(itemsToJSON([identityItem], new Map([[identityId, ordered]])), "overwrite");
    const actual = must(await client.from("item_lots").select("*").eq("item_id", identityId));
    assert.deepEqual(state(actual.filter((lot) => knownIds.includes(lot.id))), state(known));
    const newLot = actual.find((lot) => lot.units === 1);
    assert(newLot && !knownIds.includes(newLot.id) && newLot.id !== restoredNew.id);
    assert.deepEqual(
      must(await client.from("lot_freezing_events").select("*").in("lot_id", knownIds).order("id")),
      knownEvents,
    );
    must(await client.from("item_lots").delete().eq("id", newLot.id).select("id"));
  }
  console.log(
    "PASS: real export -> parse -> DB restore, overwrite twice, split purchase groups, foreign and missing origins, expiry, audit identity and all identity-order permutations",
  );
} finally {
  // Delete child lots first: their expiry trigger updates the still-live parent item.
  must(await admin.from("item_lots").delete().in("user_id", users).select("id"));
  must(await admin.from("items").delete().in("user_id", users).select("id"));
  for (const id of users) assert.equal((await admin.auth.admin.deleteUser(id)).error, null);
}
