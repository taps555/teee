"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  MANUAL_PO_TARGETS,
  normalizeManualPoTarget,
  resolveItemManualPoTarget,
  buildFinanceSyncItems,
  buildPoJasaRapPlanItems,
  buildPoBoronganRapPlanItems,
  findActiveBoronganRabItemMap,
  findActiveNonBoronganLocksByRabItem,
  assertProjectRabUnlockedForEdit,
  assertRabItemsNotLockedByActivePo,
} = require("./rabManualPoService");

test("normalizeManualPoTarget validates MATERIAL/JASA and rejects invalid values", () => {
  assert.equal(normalizeManualPoTarget("material"), "MATERIAL");
  assert.equal(normalizeManualPoTarget(" JASA "), "JASA");
  assert.equal(normalizeManualPoTarget(""), null);
  assert.equal(normalizeManualPoTarget(null), null);
  assert.throws(() => normalizeManualPoTarget("LAINNYA"), { statusCode: 400 });
});

test("resolveItemManualPoTarget handles explicit target, legacy default, and special items", () => {
  assert.equal(resolveItemManualPoTarget({ manualPoTarget: "JASA" }), "JASA");
  assert.equal(resolveItemManualPoTarget({ manualPoTarget: "MATERIAL" }), "MATERIAL");
  assert.equal(resolveItemManualPoTarget({ manualPoTarget: null, category: null }), "MATERIAL");
  assert.equal(resolveItemManualPoTarget({ manualPoTarget: null, category: "JASA" }), "JASA");
  assert.equal(resolveItemManualPoTarget({ manualPoTarget: "JASA", isByOwner: true }), null);
  assert.equal(resolveItemManualPoTarget({ manualPoTarget: "JASA", isStip: true }), null);
  assert.equal(resolveItemManualPoTarget({ manualPoTarget: "JASA", components: [{ id: "c1" }] }), null);
});

test("buildFinanceSyncItems splits manual MATERIAL vs JASA, uses rapUnitPrice, and skips By Owner / Stip / full-UPAH", () => {
  const project = {
    id: "proj-1",
    discipline: "SIPIL",
    rabItems: [
      {
        id: "rab-mat",
        name: "Beli Pompa Manual",
        paymentUnit: "unit",
        volume: 2,
        rapUnitPrice: 1000000,
        rabUnitPrice: 1200000,
        manualPoTarget: MANUAL_PO_TARGETS.MATERIAL,
        isByOwner: false,
        isStip: false,
        isHeaderOnly: false,
        components: [],
        children: [],
        group: { name: "MEP" },
      },
      {
        id: "rab-legacy",
        name: "Item Manual Lama",
        paymentUnit: "ls",
        volume: 1,
        rapUnitPrice: 500000,
        rabUnitPrice: 550000,
        manualPoTarget: null,
        category: null,
        isByOwner: false,
        isStip: false,
        isHeaderOnly: false,
        components: [],
        children: [],
        group: { name: "Persiapan" },
      },
      {
        id: "rab-jasa",
        name: "Jasa Borongan Pondasi",
        paymentUnit: "m2",
        volume: 10,
        rapUnitPrice: 200000,
        rabUnitPrice: 240000,
        manualPoTarget: MANUAL_PO_TARGETS.JASA,
        isByOwner: false,
        isStip: false,
        isHeaderOnly: false,
        components: [],
        children: [],
        group: { name: "Struktur" },
      },
      {
        id: "rab-owner",
        name: "AC By Owner",
        paymentUnit: "unit",
        volume: 3,
        rapUnitPrice: 0,
        rabUnitPrice: 0,
        manualPoTarget: null,
        isByOwner: true,
        isStip: false,
        isHeaderOnly: false,
        components: [],
        children: [],
      },
      {
        id: "rab-stip",
        name: "Pekerjaan Stip",
        paymentUnit: "ls",
        volume: 1,
        rapUnitPrice: 0,
        rabUnitPrice: 0,
        manualPoTarget: null,
        isByOwner: false,
        isStip: true,
        isHeaderOnly: false,
        components: [],
        children: [],
      },
      {
        id: "rab-full-upah",
        name: "Pekerjaan Tukang Saja",
        paymentUnit: "m2",
        volume: 5,
        rapUnitPrice: 100000,
        rabUnitPrice: 110000,
        isByOwner: false,
        isStip: false,
        isHeaderOnly: false,
        components: [
          { name: "Tukang Batu", unit: "OH", section: "UPAH", coefficient: 0.5, unitPrice: 150000 },
        ],
        children: [],
      },
      {
        id: "rab-mixed",
        name: "Pasang Bata",
        paymentUnit: "m2",
        volume: 4,
        rapUnitPrice: 100000,
        rabUnitPrice: 110000,
        isByOwner: false,
        isStip: false,
        isHeaderOnly: false,
        components: [
          { name: "Bata Merah", unit: "bh", section: "BAHAN", coefficient: 70, unitPrice: 1000 },
          { name: "Tukang Batu", unit: "OH", section: "UPAH", coefficient: 0.2, unitPrice: 150000 },
        ],
        children: [],
      },
    ],
  };

  const result = buildFinanceSyncItems(project);
  assert.equal(result.length, 3);
  assert.deepEqual(
    result.map((r) => ({ rabItemId: r.rabItemId, itemName: r.itemName, pricePerUnit: r.pricePerUnit })),
    [
      { rabItemId: "rab-mat", itemName: "Beli Pompa Manual", pricePerUnit: 1000000 },
      { rabItemId: "rab-legacy", itemName: "Item Manual Lama", pricePerUnit: 500000 },
      { rabItemId: "rab-mixed", itemName: "Bata Merah", pricePerUnit: 1000 },
    ],
  );
});

test("buildPoJasaRapPlanItems includes manual JASA and UPAH components, excludes MATERIAL and special items", () => {
  const rabItems = [
    {
      id: "rab-jasa",
      name: "Jasa Borongan",
      paymentUnit: "ls",
      volume: 2,
      rapUnitPrice: 300000,
      rabUnitPrice: 350000,
      manualPoTarget: "JASA",
      isHeaderOnly: false,
      isByOwner: false,
      isStip: false,
    },
    {
      id: "rab-mat",
      name: "Item Material Mantan Jasa",
      paymentUnit: "ls",
      volume: 1,
      rapUnitPrice: 100000,
      rabUnitPrice: 110000,
      category: "JASA",
      manualPoTarget: "MATERIAL",
      isHeaderOnly: false,
      isByOwner: false,
      isStip: false,
    },
    {
      id: "rab-owner",
      name: "Jasa By Owner",
      paymentUnit: "ls",
      volume: 1,
      rapUnitPrice: 0,
      rabUnitPrice: 0,
      manualPoTarget: "JASA",
      isHeaderOnly: false,
      isByOwner: true,
      isStip: false,
    },
  ];
  const rabItemComps = [
    {
      id: "comp-1",
      name: "Mandor",
      unit: "OH",
      coefficient: 0.25,
      unitPrice: 200000,
      rabItem: {
        id: "rab-mixed",
        name: "Galian Tanah",
        volume: 8,
        isHeaderOnly: false,
        isByOwner: false,
        isStip: false,
      },
    },
  ];

  const items = buildPoJasaRapPlanItems(rabItems, rabItemComps);
  assert.equal(items.length, 2);
  assert.equal(items[0].rabItemId, "rab-jasa");
  assert.equal(items[0].rapPrice, 300000);
  assert.equal(items[1].uniqueId, "comp_comp-1");
  assert.equal(items[1].rapQty, 2);
});

test("assertProjectRabUnlockedForEdit throws 409 when project rabStatus is LOCKED", async () => {
  const dbLocked = {
    project: { findUnique: async () => ({ id: "p1", rabStatus: "LOCKED" }) },
  };
  await assert.rejects(
    () => assertProjectRabUnlockedForEdit(dbLocked, "p1"),
    { statusCode: 409 },
  );

  const dbDraft = {
    project: { findUnique: async () => ({ id: "p1", rabStatus: "DRAFT" }) },
  };
  await assert.doesNotReject(() => assertProjectRabUnlockedForEdit(dbDraft, "p1"));
});

test("assertRabItemsNotLockedByActivePo blocks active PO Material/Jasa and SPK Subcon, allows REJECTED", async () => {
  const dbWithActivePo = {
    purchaseOrderItem: {
      findMany: async () => [
        {
          id: "poi-1",
          rabItemId: null,
          description: "Pompa",
          purchaseOrder: { id: "po-1", poNumber: "PO/GLD/01", status: "BELUM_APPROVE", kategoriPO: "MATERIAL" },
          materialRequest: { id: "mr-1", rabItemId: "rab-1", itemName: "Pompa", jobName: "MEP", groupName: "MEP" },
        },
      ],
    },
    spkContract: { findMany: async () => [] },
  };

  await assert.rejects(
    () => assertRabItemsNotLockedByActivePo(dbWithActivePo, "p1", [{ id: "rab-1", name: "Pompa" }]),
    (err) => err.statusCode === 409 && /PO\/GLD\/01/.test(err.message),
  );

  await assert.doesNotReject(() =>
    assertRabItemsNotLockedByActivePo(dbWithActivePo, "p1", [{ id: "rab-2", name: "Pipa" }]),
  );

  const dbWithSpk = {
    purchaseOrderItem: { findMany: async () => [] },
    spkContract: {
      findMany: async () => [
        {
          id: "spk-1",
          spkNumber: "SPK-SUB-01",
          status: "DITANDATANGANI",
          snapshot: { workScope: [{ rabItemId: "rab-3", poJasaItemId: "poi-jasa" }] },
        },
      ],
    },
  };

  await assert.rejects(
    () => assertRabItemsNotLockedByActivePo(dbWithSpk, "p1", [{ id: "rab-3", name: "Borongan" }]),
    (err) => err.statusCode === 409 && /SPK-SUB-01/.test(err.message),
  );
});

test("buildPoBoronganRapPlanItems builds full-row RAP plan items with price-free components", () => {
  const rows = buildPoBoronganRapPlanItems([
    {
      id: "rab-leaf-1",
      name: "Pasang Plafon",
      paymentUnit: "m2",
      volume: 40,
      rapUnitPrice: 250000,
      rapTotalPrice: 10000000,
      isHeaderOnly: false,
      isByOwner: false,
      isStip: false,
      children: [],
      group: { name: "Interior" },
      components: [
        { section: "UPAH", name: "Tukang Plafon", unit: "oh", coefficient: 0.2, unitPrice: 150000 },
        { section: "BAHAN", name: "Gypsum", unit: "lbr", coefficient: 0.36, unitPrice: 70000 },
      ],
    },
    {
      id: "rab-header-skip",
      name: "Header",
      isHeaderOnly: true,
      components: [],
    },
  ]);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].uniqueId, "baris_rab-leaf-1");
  assert.equal(rows[0].isBoronganRow, true);
  assert.equal(rows[0].rapTotal, 10000000);
  assert.equal(rows[0].materialCount, 1);
  assert.equal(rows[0].upahCount, 1);
  assert.equal(rows[0].bundledComponents[0].section, "BAHAN");
  assert.equal("unitPrice" in rows[0].bundledComponents[0], false);
});

test("findActiveBoronganRabItemMap and findActiveNonBoronganLocksByRabItem map locks cleanly", async () => {
  const mockDb = {
    purchaseOrderItem: {
      findMany: async ({ where }) => {
        if (where.OR?.some((c) => c.isBorongan === true)) {
          return [
            {
              id: "poi-bor-1",
              rabItemId: "rab-1",
              purchaseOrder: { id: "po-bor-1", poNumber: "POJ-001", status: "APPROVED", jasa: { nama: "CV Jaya" } },
            },
          ];
        }
        return [
          {
            rabItemId: null,
            description: "Semen",
            materialRequest: { rabItemId: "rab-2" },
            purchaseOrder: { id: "po-mat-1", poNumber: "PO/GLD/001", kategoriPO: "MATERIAL", status: "BELUM_APPROVE" },
          },
        ];
      },
    },
  };

  const borMap = await findActiveBoronganRabItemMap(mockDb, "proj-1");
  assert.equal(borMap.get("rab-1")?.poNumber, "POJ-001");

  const nonBorLocks = await findActiveNonBoronganLocksByRabItem(mockDb, "proj-1", ["rab-2"]);
  assert.equal(nonBorLocks.get("rab-2")?.[0]?.poNumber, "PO/GLD/001");
});
