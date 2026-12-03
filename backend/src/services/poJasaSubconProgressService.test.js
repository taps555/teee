"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  attachSubconProgressToPos,
  computePoJasaSubconProgress,
} = require("./poJasaSubconProgressService");

test("attachSubconProgressToPos only enriches JASA PO items with signed SPK dailyProgressSubcon", async () => {
  let capturedWhere = null;
  const mockPrisma = {
    dailyProgressSubcon: {
      findMany: async ({ where }) => {
        capturedWhere = where;
        return [
          {
            id: "dps-1",
            spkContractId: "spk-1",
            poJasaItemId: "item-jasa-1",
            date: new Date("2026-12-01T00:00:00Z"),
            progressPercent: 45,
          },
        ];
      },
    },
  };

  const pos = [
    {
      id: "po-jasa",
      kategoriPO: "JASA",
      items: [
        { id: "item-jasa-1", name: "Pekerjaan MEP" },
        { id: "item-jasa-2", name: "Pekerjaan Finishing" },
      ],
    },
    {
      id: "po-material",
      kategoriPO: "MATERIAL",
      items: [{ id: "item-mat-1", name: "Semen" }],
    },
  ];

  const result = await attachSubconProgressToPos(mockPrisma, pos);

  assert.strictEqual(result, pos);
  assert.deepEqual(capturedWhere.poJasaItemId.in, [
    "item-jasa-1",
    "item-jasa-2",
  ]);
  assert.deepEqual(capturedWhere.spkContract.status.in, [
    "DITANDATANGANI",
    "SELESAI",
  ]);
  assert.equal(pos[0].items[0].dailyProgressSubcon.length, 1);
  assert.equal(pos[0].items[0].dailyProgressSubcon[0].progressPercent, 45);
  assert.deepEqual(pos[0].items[1].dailyProgressSubcon, []);
  assert.equal(pos[1].items[0].dailyProgressSubcon, undefined);
});

test("computePoJasaSubconProgress calculates weighted progress & proportional maxPlafonBayar", async () => {
  const mockPrisma = {
    dailyProgressSubcon: {
      findMany: async () => [
        { poJasaItemId: "item-1", progressPercent: 60 },
        { poJasaItemId: "item-1", progressPercent: 40 }, // total 100% on 10M item
        { poJasaItemId: "item-2", progressPercent: 0 }, // 0% on 30M item
      ],
    },
  };

  const result = await computePoJasaSubconProgress(mockPrisma, {
    po: {
      id: "po-1",
      projectId: "proj-1",
      items: [
        { id: "item-1", total: 10_000_000 },
        { id: "item-2", qty: 3, unitPrice: 10_000_000 },
      ],
    },
    totalTagihan: 40_000_000,
    totalTerbayar: 2_500_000,
  });

  // 10M achieved out of 40M total = 25%
  assert.equal(result.progressJoPercent, 25);
  assert.equal(result.totalTagihan, 40_000_000);
  assert.equal(result.maxPlafonBayar, 10_000_000);
  assert.equal(result.totalTerbayar, 2_500_000);
  assert.equal(result.sisaPlafonBayar, 7_500_000);
});

test("computePoJasaSubconProgress caps per-item progress sum at 100% and handles missing rows", async () => {
  const mockPrisma = {
    dailyProgressSubcon: {
      findMany: async () => [
        { poJasaItemId: "item-1", progressPercent: 70 },
        { poJasaItemId: "item-1", progressPercent: 55 }, // 125% raw -> capped at 100%
      ],
    },
  };

  const capped = await computePoJasaSubconProgress(mockPrisma, {
    po: {
      id: "po-1",
      items: [{ id: "item-1", total: 20_000_000 }],
    },
    totalTagihan: 20_000_000,
    totalTerbayar: 5_000_000,
  });

  assert.equal(capped.progressJoPercent, 100);
  assert.equal(capped.maxPlafonBayar, 20_000_000);
  assert.equal(capped.sisaPlafonBayar, 15_000_000);

  const emptyPrisma = {
    dailyProgressSubcon: { findMany: async () => [] },
  };
  const zeroResult = await computePoJasaSubconProgress(emptyPrisma, {
    po: {
      id: "po-2",
      items: [{ id: "item-3", total: 15_000_000 }],
    },
    totalTagihan: 15_000_000,
    totalTerbayar: 0,
  });

  assert.equal(zeroResult.progressJoPercent, 0);
  assert.equal(zeroResult.maxPlafonBayar, 0);
  assert.equal(zeroResult.sisaPlafonBayar, 0);
});

test("computePoJasaSubconProgress falls back to 100% without PO/project and aggregates project SPK when PO has no items", async () => {
  const noPoResult = await computePoJasaSubconProgress(
    {},
    {
      po: null,
      projectId: null,
      totalTagihan: 12_000_000,
      totalTerbayar: 4_000_000,
    },
  );
  assert.equal(noPoResult.progressJoPercent, 100);
  assert.equal(noPoResult.maxPlafonBayar, 12_000_000);
  assert.equal(noPoResult.sisaPlafonBayar, 8_000_000);

  const mockProjectPrisma = {
    spkContract: {
      findMany: async () => [
        {
          id: "spk-1",
          snapshot: {
            workScope: [
              { poJasaItemId: "i-1", totalPrice: 10_000_000 },
              { poJasaItemId: "i-2", volume: 2, unitPrice: 5_000_000 },
            ],
          },
        },
      ],
    },
    dailyProgressSubcon: {
      findMany: async () => [
        { spkContractId: "spk-1", poJasaItemId: "i-1", progressPercent: 50 },
        { spkContractId: "spk-1", poJasaItemId: "i-2", progressPercent: 50 },
      ],
    },
  };

  const projResult = await computePoJasaSubconProgress(mockProjectPrisma, {
    po: { id: "po-empty", projectId: "proj-1", items: [] },
    totalTagihan: 20_000_000,
    totalTerbayar: 0,
  });
  assert.equal(projResult.progressJoPercent, 50);
  assert.equal(projResult.maxPlafonBayar, 10_000_000);
  assert.equal(projResult.sisaPlafonBayar, 10_000_000);
});
