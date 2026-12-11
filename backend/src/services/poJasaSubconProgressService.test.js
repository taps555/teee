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

test("computePoJasaSubconProgress supports signed SPK DP at 0% progress and Option B formula as progress grows", async () => {
  let progressPercentForItem = 0;
  const mockPrisma = {
    spkContract: {
      findMany: async () => [
        {
          id: "spk-signed-1",
          spkNumber: "001/SPK/011/012/DJP/2026",
          status: "DITANDATANGANI",
          contractValue: 100_000_000,
          dpMode: "PERCENT",
          dpPercent: 30,
          dpAmount: 30_000_000,
          snapshot: {
            workScope: [
              { poJasaItemId: "item-bor-1", totalPrice: 60_000_000 },
              { poJasaItemId: "item-bor-2", totalPrice: 40_000_000 },
            ],
          },
        },
      ],
    },
    dailyProgressSubcon: {
      findMany: async () =>
        progressPercentForItem > 0
          ? [{ poJasaItemId: "item-bor-1", progressPercent: progressPercentForItem }]
          : [],
    },
  };

  // Multi-PO single SPK: PO-1 = 60jt dari kontrak 100jt (DP 30%), jadi kuota DP PO-1 = 18jt.
  const atZero = await computePoJasaSubconProgress(mockPrisma, {
    po: {
      id: "po-bor-1",
      projectId: "proj-1",
      items: [
        { id: "item-bor-1", total: 60_000_000, isRejected: false },
        { id: "item-bor-rejected", total: 20_000_000, isRejected: true },
      ],
    },
    totalTagihan: 60_000_000,
    totalTerbayar: 0,
  });

  assert.equal(atZero.progressJoPercent, 0);
  assert.equal(atZero.dpPlafon, 18_000_000);
  assert.equal(atZero.progressPlafon, 0);
  assert.equal(atZero.maxPlafonBayar, 18_000_000);
  assert.equal(atZero.sisaPlafonBayar, 18_000_000);
  assert.equal(atZero.hasSignedSpk, true);

  // Progress 50% -> Opsi B: DP 18jt + 50% * (60jt - 18jt) = 18jt + 21jt = 39jt
  progressPercentForItem = 50;
  const atHalf = await computePoJasaSubconProgress(mockPrisma, {
    po: {
      id: "po-bor-1",
      projectId: "proj-1",
      items: [{ id: "item-bor-1", total: 60_000_000, isRejected: false }],
    },
    totalTagihan: 60_000_000,
    totalTerbayar: 18_000_000,
  });

  assert.equal(atHalf.progressJoPercent, 50);
  assert.equal(atHalf.dpPlafon, 18_000_000);
  assert.equal(atHalf.progressPlafon, 21_000_000);
  assert.equal(atHalf.maxPlafonBayar, 39_000_000);
  assert.equal(atHalf.sisaPlafonBayar, 21_000_000);
});

test("computePoJasaSubconProgress matches signed SPK DP via poId or snapshot fallback", async () => {
  const mockPrisma = {
    spkContract: {
      findMany: async () => [
        {
          id: "spk-fallback-1",
          spkNumber: "002/SPK/011/012/DJP/2026",
          status: "DITANDATANGANI",
          contractValue: 50_000_000,
          dpAmount: 0,
          snapshot: {
            dpAmount: 10_000_000,
            workScope: [{ poId: "po-match-1", totalPrice: 50_000_000 }],
          },
        },
      ],
    },
    dailyProgressSubcon: { findMany: async () => [] },
  };

  const res = await computePoJasaSubconProgress(mockPrisma, {
    po: {
      id: "po-match-1",
      projectId: "proj-1",
      items: [{ id: "poi-new-1", total: 50_000_000, isRejected: false }],
    },
    totalTagihan: 50_000_000,
    totalTerbayar: 0,
  });

  assert.equal(res.dpPlafon, 10_000_000);
  assert.equal(res.maxPlafonBayar, 10_000_000);
  assert.equal(res.hasSignedSpk, true);
});

test("attachSubconProgressToPos marks hasSignedSpk only on matching JASA POs", async () => {
  const mockPrisma = {
    dailyProgressSubcon: { findMany: async () => [] },
    spkContract: {
      findMany: async () => [
        {
          id: "spk-signed-1",
          projectId: "proj-1",
          spkNumber: "SPK-SUB-001",
          status: "DITANDATANGANI",
          snapshot: {
            workScope: [{ poJasaItemId: "item-signed-1" }],
          },
        },
        {
          id: "spk-signed-2",
          projectId: "proj-1",
          spkNumber: "SPK-SUB-002",
          status: "SELESAI",
          snapshot: {
            workScope: [{ poId: "po-signed-by-id" }],
          },
        },
      ],
    },
  };

  const pos = [
    {
      id: "po-signed-by-item",
      projectId: "proj-1",
      kategoriPO: "JASA",
      items: [{ id: "item-signed-1", isRejected: false }],
    },
    {
      id: "po-signed-by-id",
      projectId: "proj-1",
      kategoriPO: "JASA",
      items: [{ id: "item-other-1", isRejected: false }],
    },
    {
      id: "po-unsigned",
      projectId: "proj-1",
      kategoriPO: "JASA",
      items: [{ id: "item-unsigned-1", isRejected: false }],
    },
    {
      id: "po-material",
      projectId: "proj-1",
      kategoriPO: "MATERIAL",
      items: [{ id: "item-mat-1" }],
    },
  ];

  await attachSubconProgressToPos(mockPrisma, pos);

  assert.equal(pos[0].hasSignedSpk, true);
  assert.deepEqual(pos[0].signedSpkNumbers, ["SPK-SUB-001"]);
  assert.equal(pos[1].hasSignedSpk, true);
  assert.deepEqual(pos[1].signedSpkNumbers, ["SPK-SUB-002"]);
  assert.equal(pos[2].hasSignedSpk, false);
  assert.deepEqual(pos[2].signedSpkNumbers, []);
  assert.equal(pos[3].hasSignedSpk, undefined);
});
