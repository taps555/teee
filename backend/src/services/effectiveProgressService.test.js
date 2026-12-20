"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  loadEffectiveProgressContext,
  resolveEffectiveDailyProgress,
  isRabItemCoveredByUnlockedSubcon,
  buildDailySummary,
} = require("./effectiveProgressService");

test("resolveEffectiveDailyProgress prioritizes DailyProgressSubcon and falls back to DailyProgress (Opsi A)", async () => {
  const mockPrisma = {
    spkContract: {
      findMany: async () => [
        {
          id: "spk-1",
          projectId: "proj-1",
          spkNumber: "001/SPK",
          status: "DITANDATANGANI",
          snapshot: {
            workScope: [
              { poJasaItemId: "poj-1", rabItemId: "rab-subcon-active", totalPrice: 1000000 },
              { poJasaItemId: "poj-2", rabItemId: "rab-subcon-legacy-fallback", totalPrice: 500000 },
            ],
          },
        },
      ],
    },
    purchaseOrderItem: {
      findMany: async () => [],
    },
    dailyProgressSubcon: {
      findMany: async () => [
        {
          id: "dps-1",
          spkContractId: "spk-1",
          poJasaItemId: "poj-1",
          rabItemId: "rab-subcon-active",
          date: new Date("2026-11-02T00:00:00.000Z"),
          progressPercent: 40,
          photoUrls: ["/uploads/progress-subcon/sub-1.jpg"],
        },
      ],
    },
  };

  const ctx = await loadEffectiveProgressContext(mockPrisma, ["proj-1"]);

  // 1. Item dengan entry di DailyProgressSubcon memprioritaskan data & foto subcon
  const subconEff = resolveEffectiveDailyProgress(ctx, "proj-1", "rab-subcon-active", [
    { date: new Date("2026-11-01T00:00:00.000Z"), progressPercent: 10, photoUrls: ["/uploads/progress/old.jpg"] },
  ]);
  assert.equal(subconEff.source, "SUBCON");
  assert.equal(subconEff.isSubconMapped, true);
  assert.equal(subconEff.entries.length, 1);
  assert.equal(subconEff.entries[0].progressPercent, 40);
  assert.deepEqual(subconEff.entries[0].photoUrls, ["/uploads/progress-subcon/sub-1.jpg"]);

  // 2. Item masuk SPK Subcon tapi belum pernah diisi di Subcon -> fallback ke DailyProgress lama (LEGACY_CLIENT)
  const legacyEff = resolveEffectiveDailyProgress(ctx, "proj-1", "rab-subcon-legacy-fallback", [
    { date: new Date("2026-11-01T00:00:00.000Z"), progressPercent: 25, photoUrls: ["/uploads/progress/old-legacy.jpg"] },
  ]);
  assert.equal(legacyEff.source, "LEGACY_CLIENT");
  assert.equal(legacyEff.isSubconMapped, true);
  assert.equal(legacyEff.entries.length, 1);
  assert.equal(legacyEff.entries[0].progressPercent, 25);
  assert.deepEqual(legacyEff.entries[0].photoUrls, ["/uploads/progress/old-legacy.jpg"]);

  // 3. Item tidak masuk SPK Subcon -> NON_SUBCON
  const nonSubconEff = resolveEffectiveDailyProgress(ctx, "proj-1", "rab-non-subcon", [
    { date: new Date("2026-11-01T00:00:00.000Z"), progressPercent: 60, photoUrls: ["/uploads/progress/ns.jpg"] },
  ]);
  assert.equal(nonSubconEff.source, "NON_SUBCON");
  assert.equal(nonSubconEff.isSubconMapped, false);
  assert.equal(nonSubconEff.entries[0].progressPercent, 60);

  assert.equal(isRabItemCoveredByUnlockedSubcon(ctx, "proj-1", "rab-subcon-active"), true);
  assert.equal(isRabItemCoveredByUnlockedSubcon(ctx, "proj-1", "rab-non-subcon"), false);
});

test("resolveEffectiveDailyProgress computes weighted average when multiple SPK scopes map to one rabItemId", async () => {
  const mockPrisma = {
    spkContract: {
      findMany: async () => [
        {
          id: "spk-a",
          projectId: "proj-1",
          spkNumber: "001/SPK",
          status: "DITANDATANGANI",
          snapshot: {
            workScope: [{ poJasaItemId: "poj-a", rabItemId: "rab-shared", volume: 60, totalPrice: 600000 }],
          },
        },
        {
          id: "spk-b",
          projectId: "proj-1",
          spkNumber: "002/SPK",
          status: "SELESAI",
          snapshot: {
            workScope: [{ poJasaItemId: "poj-b", rabItemId: "rab-shared", volume: 40, totalPrice: 400000 }],
          },
        },
      ],
    },
    purchaseOrderItem: { findMany: async () => [] },
    dailyProgressSubcon: {
      findMany: async () => [
        {
          id: "dps-a1",
          spkContractId: "spk-a",
          poJasaItemId: "poj-a",
          date: new Date("2026-11-01T00:00:00.000Z"),
          progressPercent: 50,
          photoUrls: ["/uploads/progress-subcon/a.jpg", "/uploads/progress-subcon/shared.jpg"],
        },
        {
          id: "dps-b1",
          spkContractId: "spk-b",
          poJasaItemId: "poj-b",
          date: new Date("2026-11-01T00:00:00.000Z"),
          progressPercent: 50,
          photoUrls: ["/uploads/progress-subcon/b.jpg", "/uploads/progress-subcon/shared.jpg"],
        },
      ],
    },
  };

  const ctx = await loadEffectiveProgressContext(mockPrisma, ["proj-1"]);
  const res = resolveEffectiveDailyProgress(ctx, "proj-1", "rab-shared", []);
  // (0.6 * 50) + (0.4 * 50) = 50%
  assert.equal(res.entries.length, 1);
  assert.equal(res.entries[0].progressPercent, 50);
  assert.deepEqual(res.entries[0].photoUrls, [
    "/uploads/progress-subcon/a.jpg",
    "/uploads/progress-subcon/shared.jpg",
    "/uploads/progress-subcon/b.jpg",
  ]);
});

test("buildDailySummary computes dailyWeight, cumulativeWeight, itemCount, and photoCount", () => {
  const days = [
    { dayNumber: 1, date: new Date("2026-11-01T00:00:00.000Z") },
    { dayNumber: 2, date: new Date("2026-11-02T00:00:00.000Z") },
  ];
  const items = [
    {
      hasChildren: true,
      dailyBreakdown: [
        { dayNumber: 1, bobot: null, progress: 0, photoUrls: [] },
        { dayNumber: 2, bobot: null, progress: 0, photoUrls: [] },
      ],
    },
    {
      hasChildren: false,
      dailyBreakdown: [
        { dayNumber: 1, bobot: 12.5, progress: 50, hasProgress: true, photoUrls: ["p1.jpg"] },
        { dayNumber: 2, bobot: 12.5, progress: 50, hasProgress: true, photoUrls: [] },
      ],
    },
    {
      hasChildren: false,
      dailyBreakdown: [
        { dayNumber: 1, bobot: 0, progress: 0, hasProgress: false, photoUrls: [] },
        { dayNumber: 2, bobot: 25, progress: 50, hasProgress: true, photoUrls: ["p2.jpg", "p3.jpg"] },
      ],
    },
  ];

  const summary = buildDailySummary(days, items);
  assert.equal(summary.length, 2);
  assert.deepEqual(
    {
      dayNumber: summary[0].dayNumber,
      dateKey: summary[0].dateKey,
      dailyWeight: summary[0].dailyWeight,
      cumulativeWeight: summary[0].cumulativeWeight,
      itemCount: summary[0].itemCount,
      photoCount: summary[0].photoCount,
    },
    {
      dayNumber: 1,
      dateKey: "2026-11-01",
      dailyWeight: 12.5,
      cumulativeWeight: 12.5,
      itemCount: 1,
      photoCount: 1,
    },
  );
  assert.deepEqual(
    {
      dayNumber: summary[1].dayNumber,
      dateKey: summary[1].dateKey,
      dailyWeight: summary[1].dailyWeight,
      cumulativeWeight: summary[1].cumulativeWeight,
      itemCount: summary[1].itemCount,
      photoCount: summary[1].photoCount,
    },
    {
      dayNumber: 2,
      dateKey: "2026-11-02",
      dailyWeight: 37.5,
      cumulativeWeight: 50,
      itemCount: 2,
      photoCount: 2,
    },
  );
});

test("resolveEffectiveDailyProgress caps legacy DailyProgress cumulative at 100% chronologically", () => {
  const ctx = { byProject: new Map() };
  const res = resolveEffectiveDailyProgress(ctx, "proj-1", "rab-legacy-cap", [
    { date: new Date("2026-11-03T00:00:00.000Z"), progressPercent: 70, photoUrls: [] },
    { date: new Date("2026-11-01T00:00:00.000Z"), progressPercent: 60, photoUrls: [] },
    { date: new Date("2026-11-05T00:00:00.000Z"), progressPercent: 30, photoUrls: [] },
  ]);
  assert.deepEqual(
    res.entries.map((e) => e.progressPercent),
    [60, 40, 0],
  );
});
