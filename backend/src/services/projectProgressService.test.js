"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

function loadProjectProgressServiceWithPrisma(mockPrisma) {
  const prismaPath = require.resolve("../lib/prisma");
  const servicePath = require.resolve("./projectProgressService");
  const oldPrisma = require.cache[prismaPath];
  const oldService = require.cache[servicePath];

  require.cache[prismaPath] = {
    id: prismaPath,
    filename: prismaPath,
    loaded: true,
    exports: mockPrisma,
  };
  delete require.cache[servicePath];

  const service = require(servicePath);
  return {
    service,
    restore() {
      delete require.cache[servicePath];
      if (oldService) require.cache[servicePath] = oldService;
      if (oldPrisma) require.cache[prismaPath] = oldPrisma;
      else delete require.cache[prismaPath];
    },
  };
}

test("getProjectsProgressMap combines DailyProgressSubcon with Opsi A fallback to DailyProgress", async () => {
  const mockPrisma = {
    rabItem: {
      findMany: async () => [
        {
          id: "rab-sub",
          projectId: "proj-1",
          rapTotalPrice: 1000000,
          rabTotalPrice: 1000000,
          isHeaderOnly: false,
          bvItem: null,
          dailyProgress: [{ progressPercent: 10 }],
        },
        {
          id: "rab-legacy",
          projectId: "proj-1",
          rapTotalPrice: 1000000,
          rabTotalPrice: 1000000,
          isHeaderOnly: false,
          bvItem: null,
          dailyProgress: [{ date: new Date("2026-11-01T00:00:00.000Z"), progressPercent: 40 }],
        },
      ],
    },
    spkContract: {
      findMany: async () => [
        {
          id: "spk-1",
          projectId: "proj-1",
          spkNumber: "001/SPK",
          status: "DITANDATANGANI",
          snapshot: {
            workScope: [{ poJasaItemId: "poj-1", rabItemId: "rab-sub", totalPrice: 1000000 }],
          },
        },
      ],
    },
    purchaseOrderItem: { findMany: async () => [] },
    dailyProgressSubcon: {
      findMany: async () => [
        {
          id: "dps-1",
          spkContractId: "spk-1",
          poJasaItemId: "poj-1",
          date: new Date("2026-11-02T00:00:00.000Z"),
          progressPercent: 80,
          photoUrls: [],
        },
      ],
    },
  };

  const loaded = loadProjectProgressServiceWithPrisma(mockPrisma);
  try {
    const map = await loaded.service.getProjectsProgressMap(["proj-1"]);
    const info = map.get("proj-1");
    // 50% bobot * 80% (subcon) + 50% bobot * 40% (legacy fallback) = 40 + 20 = 60%
    assert.equal(info.progress, 60);
    assert.equal(info.phase, "CONSTRUCTION");
  } finally {
    loaded.restore();
  }
});
