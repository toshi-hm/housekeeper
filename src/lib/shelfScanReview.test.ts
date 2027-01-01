import { QueryClient } from "@tanstack/react-query";
import { expect, test } from "bun:test";

import {
  clearShelfScanReview,
  getShelfScanReview,
  markShelfScanNameRegistered,
  saveShelfScanReview,
} from "./shelfScanReview";

test("登録した候補を1つだけ除き、残りを保つ", () => {
  const qc = new QueryClient();
  const possiblyConsumed = [{ id: "item-1", name: "牛乳" }];
  saveShelfScanReview(qc, { possiblyConsumed, possiblyUnregistered: ["醤油", "味噌", "醤油"] });
  expect(markShelfScanNameRegistered(qc, "醤油")).toBe(true);
  expect(getShelfScanReview(qc)).toEqual({
    possiblyConsumed,
    possiblyUnregistered: ["味噌", "醤油"],
  });
});

test("確認の続きがない、または候補にない名前なら false", () => {
  const qc = new QueryClient();
  expect(markShelfScanNameRegistered(qc, "醤油")).toBe(false);
  saveShelfScanReview(qc, { possiblyConsumed: [], possiblyUnregistered: ["味噌"] });
  expect(markShelfScanNameRegistered(qc, "醤油")).toBe(false);
  clearShelfScanReview(qc);
  expect(getShelfScanReview(qc)).toBeUndefined();
});
