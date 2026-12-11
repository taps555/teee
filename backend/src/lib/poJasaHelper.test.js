"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  resolvePoJasaItemRap,
  attachJasaRapFields,
  findPendingPoJasaConflict,
} = require("./poJasaHelper");

test("resolvePoJasaItemRap prefers rapUnitPrice over rabUnitPrice for direct RabItem", () => {
  const rabItem = {
    id: "rab-1",
    name: "Pekerjaan Bongkar",
    volume: 25,
    rapUnitPrice: 100000,
    rabUnitPrice: 125000,
    components: [],
  };

  const result = resolvePoJasaItemRap({ description: "Pekerjaan Bongkar" }, rabItem);
  assert.deepEqual(result, { rapQty: 25, rapPrice: 100000 });
});

test("resolvePoJasaItemRap uses UPAH component qty and unitPrice instead of parent RabItem", () => {
  const rabItem = {
    id: "rab-2",
    name: "Pasang Dinding Bata",
    volume: 100,
    rapUnitPrice: 300000,
    rabUnitPrice: 360000,
    components: [
      { id: "c-1", section: "UPAH", name: "Mandor", coefficient: 0.05, unitPrice: 180000 },
      { id: "c-2", section: "BAHAN", name: "Bata Merah", coefficient: 70, unitPrice: 1000 },
    ],
  };

  const result = resolvePoJasaItemRap(
    { description: "Mandor (Pasang Dinding Bata)" },
    rabItem
  );
  assert.deepEqual(result, { rapQty: 5, rapPrice: 180000 });
});

test("attachJasaRapFields enriches PO Jasa items without touching Material PO", () => {
  const jasaPo = {
    id: "po-1",
    kategoriPO: "JASA",
    items: [
      {
        id: "poi-1",
        description: "Mandor (Pasang Dinding Bata)",
        qty: 5,
        unitPrice: 180000,
        rabItem: {
          name: "Pasang Dinding Bata",
          volume: 100,
          rapUnitPrice: 300000,
          components: [
            { section: "UPAH", name: "Mandor", coefficient: 0.05, unitPrice: 180000 },
          ],
        },
      },
    ],
  };

  const enriched = attachJasaRapFields(jasaPo);
  assert.equal(enriched.items[0].rapQty, 5);
  assert.equal(enriched.items[0].rapPrice, 180000);

  const matPo = { id: "po-2", kategoriPO: "MATERIAL", items: [{ id: "poi-2", description: "Semen" }] };
  assert.deepEqual(attachJasaRapFields(matPo), matPo);
});

test("findPendingPoJasaConflict blocks pending BELUM_APPROVE / MENUNGGU_ATASAN items", () => {
  const pending = [
    {
      rabItemId: "rab-1",
      description: "Mandor (Pasang Dinding Bata)",
      purchaseOrder: { poNumber: "POJ-001", status: "BELUM_APPROVE" },
    },
    {
      rabItemId: "rab-2",
      description: "Tukang (Plesteran)",
      purchaseOrder: { poNumber: "POJ-002", status: "MENUNGGU_ATASAN" },
    },
    {
      rabItemId: "rab-3",
      description: "Pekerja (Galian)",
      purchaseOrder: { poNumber: "POJ-003", status: "REJECTED" },
    },
  ];

  const c1 = findPendingPoJasaConflict(
    { rabItemId: "rab-1", description: "mandor (pasang dinding bata)" },
    pending
  );
  assert.equal(c1?.purchaseOrder?.poNumber, "POJ-001");

  const c2 = findPendingPoJasaConflict(
    { rabItemId: "rab-2", description: "Tukang (Plesteran)" },
    pending
  );
  assert.equal(c2?.purchaseOrder?.poNumber, "POJ-002");

  const c3 = findPendingPoJasaConflict(
    { rabItemId: "rab-3", description: "Pekerja (Galian)" },
    pending
  );
  assert.equal(c3, null);
});

test("resolvePoJasaItemRap and attachJasaRapFields handle isBorongan with full row RAP and price-free bundledComponents", () => {
  const rabItem = {
    id: "rab-bor-1",
    name: "Pasang Plafon Gypsum",
    volume: 50,
    rapUnitPrice: 200000,
    rapTotalPrice: 10000000,
    components: [
      { section: "UPAH", name: "Tukang Plafon", unit: "oh", coefficient: 0.2, unitPrice: 150000 },
      { section: "BAHAN", name: "Gypsum Board 9mm", unit: "lbr", coefficient: 0.36, unitPrice: 70000 },
      { section: "ALAT", name: "Scaffolding", unit: "set", coefficient: 0.05, unitPrice: 50000 },
    ],
  };

  const rap = resolvePoJasaItemRap(
    { isBorongan: true, description: "Pasang Plafon Gypsum" },
    rabItem
  );
  assert.deepEqual(rap, { rapQty: 50, rapPrice: 200000, rapTotal: 10000000 });

  const enriched = attachJasaRapFields({
    id: "po-bor-1",
    kategoriPO: "JASA",
    isBorongan: true,
    items: [
      {
        id: "poi-bor-1",
        isBorongan: true,
        isLumpSum: true,
        qty: 1,
        unit: "LS",
        unitPrice: 9500000,
        total: 9500000,
        rabItem,
      },
    ],
  });

  const item = enriched.items[0];
  assert.equal(item.rapTotal, 10000000);
  assert.equal(item.bundledComponents.length, 3);
  assert.equal(item.bundledComponents[0].section, "BAHAN");
  assert.equal(item.bundledComponents[0].volume, 18);
  assert.equal("unitPrice" in item.bundledComponents[0], false);
});

test("findPendingPoJasaConflict blocks borongan vs non-borongan on same rabItemId and ignores isRejected", () => {
  const pending = [
    {
      rabItemId: "rab-10",
      isBorongan: true,
      isRejected: false,
      description: "Pasang Plafon Gypsum",
      purchaseOrder: { poNumber: "POJ-010", status: "BELUM_APPROVE", isBorongan: true },
    },
    {
      rabItemId: "rab-11",
      isBorongan: true,
      isRejected: true,
      description: "Pasang Keramik",
      purchaseOrder: { poNumber: "POJ-011", status: "MENUNGGU_ATASAN", isBorongan: true },
    },
  ];

  const c1 = findPendingPoJasaConflict(
    { rabItemId: "rab-10", isBorongan: false, description: "Tukang Plafon (Pasang Plafon Gypsum)" },
    pending
  );
  assert.equal(c1?.purchaseOrder?.poNumber, "POJ-010");

  const c2 = findPendingPoJasaConflict(
    { rabItemId: "rab-11", isBorongan: true, description: "Pasang Keramik" },
    pending
  );
  assert.equal(c2, null);
});
