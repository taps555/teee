"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function loadJoinOpnameSubconRouterWithPrisma(mockPrisma) {
  const prismaPath = require.resolve("../../lib/prisma");
  const servicePath = require.resolve("../../services/joinOpnameSubconService");
  const routePath = require.resolve("./joinOpnameSubcon.routes");
  const oldPrisma = require.cache[prismaPath];
  const oldService = require.cache[servicePath];
  const oldRoute = require.cache[routePath];

  require.cache[prismaPath] = {
    id: prismaPath,
    filename: prismaPath,
    loaded: true,
    exports: mockPrisma,
  };
  delete require.cache[servicePath];
  delete require.cache[routePath];

  const router = require(routePath);
  return {
    router,
    restore() {
      delete require.cache[routePath];
      delete require.cache[servicePath];
      if (oldRoute) require.cache[routePath] = oldRoute;
      if (oldService) require.cache[servicePath] = oldService;
      if (oldPrisma) require.cache[prismaPath] = oldPrisma;
      else delete require.cache[prismaPath];
    },
  };
}

function invokeRouter(
  router,
  { method = "GET", url = "/", body = {}, query = {} },
) {
  return new Promise((resolve, reject) => {
    const req = {
      method,
      url,
      originalUrl: `/api${url}`,
      body,
      query,
      headers: {},
    };
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
      send(payload) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
    };
    router(req, res, (err) => {
      if (err) reject(err);
      else reject(new Error(`Route ${method} ${url} did not handle request`));
    });
  });
}

test("GET /projects/:projectId/join-opname-subcon unlocks only DITANDATANGANI/SELESAI categories and uses deal SPK price + subcategory weight", async () => {
  const startDate = new Date("2026-11-01T00:00:00.000Z");
  const mockPrisma = {
    project: {
      findUnique: async () => ({
        id: "proj-1",
        name: "Proyek Uji",
        startDate,
        workCategories: [
          {
            isActive: true,
            workCategory: {
              id: "cat-sipil",
              code: "SIPIL",
              name: "Sipil",
              isActive: true,
              sortOrder: 1,
              subCategories: [],
            },
          },
          {
            isActive: true,
            workCategory: {
              id: "cat-mep",
              code: "MEP",
              name: "MEP",
              isActive: true,
              sortOrder: 2,
              subCategories: [
                { id: "sub-listrik", code: "LISTRIK", name: "Listrik", sortOrder: 1, isActive: true },
                { id: "sub-plumbing", code: "PLUMBING", name: "Plumbing", sortOrder: 2, isActive: true },
              ],
            },
          },
        ],
      }),
    },
    spkContract: {
      findMany: async () => [
        {
          id: "spk-mep-1",
          projectId: "proj-1",
          type: "SUBCON",
          status: "DITANDATANGANI",
          spkNumber: "001/SPK/010/011/DJP/2026",
          contractValue: 3000000,
          partyData: { secondParty: { name: "CV. Listrik Jaya" } },
          snapshot: {
            workScope: [
              {
                poJasaItemId: "poj-1",
                rabItemId: "rab-1",
                workCategoryId: "cat-mep",
                workSubCategoryId: "sub-listrik",
                contractorName: "CV. Listrik Jaya",
                name: "Instalasi Titik Lampu",
                unit: "ttk",
                volume: 10,
                unitPrice: 100000,
                totalPrice: 1000000,
              },
            ],
          },
        },
        {
          id: "spk-mep-2",
          projectId: "proj-1",
          type: "SUBCON",
          status: "DITANDATANGANI",
          spkNumber: "002/SPK/010/011/DJP/2026",
          contractValue: 2000000,
          partyData: { secondParty: { name: "CV. Pipa Mandiri" } },
          snapshot: {
            workScope: [
              // Legacy snapshot tanpa workCategoryId / rabItemId asli (pakai poJasaItemId)
              {
                poJasaItemId: "poj-2",
                rabItemId: "poj-2",
                name: "Instalasi Pipa Air Bersih",
                unit: "m1",
                volume: 20,
                unitPrice: 100000,
                totalPrice: 2000000,
              },
            ],
          },
        },
      ],
    },
    purchaseOrderItem: {
      findMany: async () => [
        {
          id: "poj-1",
          rabItemId: "rab-1",
          qty: 10,
          unitPrice: 100000,
          total: 1000000,
          purchaseOrder: { id: "po-1", poNumber: "POJ-001", jasa: { id: "j-1", nama: "CV. Listrik Jaya" } },
        },
        {
          id: "poj-2",
          rabItemId: "rab-2",
          qty: 20,
          unitPrice: 100000,
          total: 2000000,
          purchaseOrder: { id: "po-2", poNumber: "POJ-002", jasa: { id: "j-2", nama: "CV. Pipa Mandiri" } },
        },
      ],
    },
    rabItem: {
      findMany: async () => [
        {
          id: "rab-1",
          name: "Instalasi Titik Lampu",
          order: 1,
          group: { id: "grp-1", name: "PEKERJAAN MEP", order: 1, parent: null },
          workCategory: { id: "cat-mep", code: "MEP", name: "MEP" },
          workSubCategory: { id: "sub-listrik", code: "LISTRIK", name: "Listrik" },
          timeSchedule: {
            startDate: new Date("2026-11-01T00:00:00.000Z"),
            endDate: new Date("2026-11-03T00:00:00.000Z"),
          },
        },
        {
          id: "rab-2",
          name: "Instalasi Pipa Air Bersih",
          order: 2,
          group: { id: "grp-1", name: "PEKERJAAN MEP", order: 1, parent: null },
          workCategory: { id: "cat-mep", code: "MEP", name: "MEP" },
          workSubCategory: { id: "sub-plumbing", code: "PLUMBING", name: "Plumbing" },
          timeSchedule: null,
        },
      ],
    },
    dailyProgressSubcon: {
      findMany: async () => [
        {
          id: "dps-1",
          spkContractId: "spk-mep-1",
          poJasaItemId: "poj-1",
          date: new Date("2026-11-01T00:00:00.000Z"),
          progressPercent: 50,
          photoUrls: [],
        },
      ],
    },
  };

  const loaded = loadJoinOpnameSubconRouterWithPrisma(mockPrisma);
  try {
    // 1. Default memilih kategori unlocked pertama (MEP), SIPIL tetap locked
    const resDefault = await invokeRouter(loaded.router, {
      method: "GET",
      url: "/projects/proj-1/join-opname-subcon",
    });
    assert.equal(resDefault.status, 200);
    assert.equal(resDefault.body.locked, false);
    assert.equal(resDefault.body.activeWorkCategoryId, "cat-mep");
    assert.equal(resDefault.body.categories.length, 2);
    assert.equal(resDefault.body.categories[0].unlocked, false);
    assert.equal(resDefault.body.categories[1].unlocked, true);
    assert.equal(resDefault.body.items.length, 2);
    assert.equal(resDefault.body.totalContract, 3000000);

    const [lampu, pipa] = resDefault.body.items;
    assert.equal(lampu.contractorName, "CV. Listrik Jaya");
    assert.equal(lampu.spkNumber, "001/SPK/010/011/DJP/2026");
    assert.equal(Math.round(lampu.weight * 100) / 100, 33.33);
    assert.equal(lampu.rekapProgress, 50);

    assert.equal(pipa.contractorName, "CV. Pipa Mandiri");
    assert.equal(pipa.hasSchedule, false);
    assert.equal(pipa.workSubCategoryId, "sub-plumbing");
    assert.equal(Math.round(pipa.weight * 100) / 100, 66.67);

    // 2. Request kategori yang terkunci (SIPIL) mengembalikan pesan locked
    const resLocked = await invokeRouter(loaded.router, {
      method: "GET",
      url: "/projects/proj-1/join-opname-subcon",
      query: { workCategoryId: "cat-sipil" },
    });
    assert.equal(resLocked.status, 200);
    assert.equal(resLocked.body.locked, true);
    assert.equal(resLocked.body.lockMessage, "SPK Subcon kategori ini belum di tandatangani");
    assert.equal(resLocked.body.items.length, 0);

    // 3. Filter subkategori menghitung bobot 100% hanya dari subkategori tersebut
    const resSub = await invokeRouter(loaded.router, {
      method: "GET",
      url: "/projects/proj-1/join-opname-subcon",
      query: { workCategoryId: "cat-mep", workSubCategoryId: "sub-listrik" },
    });
    assert.equal(resSub.status, 200);
    assert.equal(resSub.body.items.length, 1);
    assert.equal(resSub.body.items[0].weight, 100);
    assert.equal(resSub.body.subCategoryCounts["sub-listrik"], 1);
    assert.equal(resSub.body.subCategoryCounts["sub-plumbing"], 1);
  } finally {
    loaded.restore();
  }
});

test("PUT /join-opname-subcon/:spkContractId/:poJasaItemId/progress rejects unsigned SPK and enforces 100% cap", async () => {
  let spkStatus = "TERBIT";
  const mockPrisma = {
    spkContract: {
      findUnique: async () => ({
        id: "spk-1",
        projectId: "proj-1",
        type: "SUBCON",
        status: spkStatus,
        snapshot: {
          workScope: [{ poJasaItemId: "poj-1", rabItemId: "rab-1", name: "Item A" }],
        },
      }),
    },
    rabItem: {
      findUnique: async () => ({
        id: "rab-1",
        timeSchedule: {
          startDate: new Date("2026-11-10T00:00:00.000Z"),
          endDate: new Date("2026-11-12T00:00:00.000Z"),
        },
      }),
    },
    dailyProgressSubcon: {
      findMany: async () => [
        { date: new Date("2026-11-10T00:00:00.000Z"), progressPercent: 80, photoUrls: [] },
      ],
      upsert: async ({ create }) => ({ id: "dps-new", ...create }),
    },
  };

  const loaded = loadJoinOpnameSubconRouterWithPrisma(mockPrisma);
  try {
    const resUnsigned = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/join-opname-subcon/spk-1/poj-1/progress",
      body: { date: "2026-11-11", progressPercent: 20 },
    });
    assert.equal(resUnsigned.status, 403);

    spkStatus = "DITANDATANGANI";
    const resOver = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/join-opname-subcon/spk-1/poj-1/progress",
      body: { date: "2026-11-11", progressPercent: 30 },
    });
    assert.equal(resOver.status, 400);
    assert.match(resOver.body.error, /100%/);

    const resOk = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/join-opname-subcon/spk-1/poj-1/progress",
      body: { date: "2026-11-11", progressPercent: 20 },
    });
    assert.equal(resOk.status, 200);
    assert.equal(resOk.body.data.progressPercent, 20);
  } finally {
    loaded.restore();
  }
});

test("DELETE /join-opname-subcon/:spkContractId/:poJasaItemId/progress/photo validates path and unlinks file", async () => {
  const uploadDir = path.resolve(process.cwd(), "public/uploads/progress-subcon");
  fs.mkdirSync(uploadDir, { recursive: true });
  const filename = `progress-subcon-test-${Date.now()}.jpg`;
  const filePath = path.join(uploadDir, filename);
  fs.writeFileSync(filePath, "dummy");
  const targetUrl = `/uploads/progress-subcon/${filename}`;

  const mockPrisma = {
    dailyProgressSubcon: {
      findUnique: async () => ({
        id: "dps-1",
        spkContractId: "spk-1",
        poJasaItemId: "poj-1",
        date: new Date("2026-11-11T00:00:00.000Z"),
        photoUrls: [targetUrl],
      }),
      update: async ({ data }) => ({ id: "dps-1", photoUrls: data.photoUrls }),
    },
  };

  const loaded = loadJoinOpnameSubconRouterWithPrisma(mockPrisma);
  try {
    const resBad = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/join-opname-subcon/spk-1/poj-1/progress/photo",
      body: { date: "2026-11-11", photoUrl: "/uploads/progress-subcon/../../secret.txt" },
    });
    assert.equal(resBad.status, 400);

    const resOk = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/join-opname-subcon/spk-1/poj-1/progress/photo",
      body: { date: "2026-11-11", photoUrl: targetUrl },
    });
    assert.equal(resOk.status, 200);
    assert.deepEqual(resOk.body.data.photoUrls, []);

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(fs.existsSync(filePath), false);
  } finally {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    loaded.restore();
  }
});

test("GET /projects/:projectId/join-opname-subcon exposes NON-SUBCON tab when uncovered leaf RabItems exist, plus dailySummary and cumulativeProgress", async () => {
  const startDate = new Date("2026-11-01T00:00:00.000Z");
  const mockPrisma = {
    project: {
      findUnique: async () => ({
        id: "proj-ns",
        name: "Proyek Non Subcon",
        startDate,
        workCategories: [],
      }),
    },
    spkContract: {
      findMany: async () => [
        {
          id: "spk-1",
          projectId: "proj-ns",
          type: "SUBCON",
          status: "DITANDATANGANI",
          spkNumber: "001/SPK",
          contractValue: 1000000,
          partyData: { secondParty: { name: "CV. A" } },
          snapshot: {
            workScope: [
              { poJasaItemId: "poj-1", rabItemId: "rab-sub", name: "Item Subcon", unit: "m2", volume: 10, unitPrice: 100000, totalPrice: 1000000 },
            ],
          },
        },
      ],
    },
    purchaseOrderItem: { findMany: async () => [] },
    rabItem: {
      findMany: async () => [
        {
          id: "rab-sub",
          name: "Item Subcon",
          order: 1,
          volume: 10,
          rapTotalPrice: 1000000,
          rapUnitPrice: 100000,
          group: { id: "g1", name: "UTAMA", order: 1, parent: null },
          bvItem: { id: "bv1", parentBvItemId: null },
          timeSchedule: { startDate, endDate: new Date("2026-11-02T00:00:00.000Z") },
          dailyProgress: [],
        },
        {
          id: "rab-parent",
          name: "Header Parent",
          order: 2,
          isHeaderOnly: false,
          volume: 1,
          rapTotalPrice: 0,
          group: { id: "g1", name: "UTAMA", order: 1, parent: null },
          bvItem: { id: "bv-p", parentBvItemId: null },
          dailyProgress: [],
        },
        {
          id: "rab-internal",
          name: "Pekerjaan Internal Harian",
          order: 3,
          paymentUnit: "ls",
          volume: 1,
          rapTotalPrice: 500000,
          rapUnitPrice: 500000,
          parentId: "rab-parent",
          group: { id: "g1", name: "UTAMA", order: 1, parent: null },
          bvItem: { id: "bv2", parentBvItemId: "bv-p" },
          timeSchedule: { startDate, endDate: new Date("2026-11-02T00:00:00.000Z") },
          dailyProgress: [
            { date: new Date("2026-11-01T00:00:00.000Z"), progressPercent: 60, photoUrls: ["/uploads/progress/ns-1.jpg"] },
          ],
        },
      ],
    },
    dailyProgressSubcon: { findMany: async () => [] },
  };

  const loaded = loadJoinOpnameSubconRouterWithPrisma(mockPrisma);
  try {
    const resList = await invokeRouter(loaded.router, {
      method: "GET",
      url: "/projects/proj-ns/join-opname-subcon",
    });
    assert.equal(resList.status, 200);
    const nonSubCat = resList.body.categories.find((c) => c.workCategoryId === "__NON_SUBCON__");
    assert.ok(nonSubCat, "NON-SUBCON category should be present");
    assert.equal(nonSubCat.isNonSubcon, true);
    assert.equal(nonSubCat.unlocked, true);
    assert.equal(nonSubCat.itemCount, 1);

    const resNonSub = await invokeRouter(loaded.router, {
      method: "GET",
      url: "/projects/proj-ns/join-opname-subcon",
      query: { workCategoryId: "__NON_SUBCON__" },
    });
    assert.equal(resNonSub.status, 200);
    assert.equal(resNonSub.body.isNonSubconView, true);
    assert.equal(resNonSub.body.items.length, 1);
    assert.equal(resNonSub.body.items[0].rabItemId, "rab-internal");
    assert.equal(resNonSub.body.items[0].isNonSubcon, true);
    assert.equal(resNonSub.body.items[0].rekapProgress, 60);
    assert.equal(resNonSub.body.items[0].dailyBreakdown[0].cumulativeProgress, 60);
    assert.equal(resNonSub.body.dailySummary.length, resNonSub.body.days.length);
    assert.ok(resNonSub.body.dailySummary.length >= 2);
    assert.equal(resNonSub.body.dailySummary[0].dailyWeight, 60);
    assert.equal(resNonSub.body.dailySummary[0].cumulativeWeight, 60);
    assert.equal(resNonSub.body.dailySummary[0].photoCount, 1);
  } finally {
    loaded.restore();
  }
});

test("PUT and DELETE /join-opname-subcon/non-subcon/:rabItemId/progress manage DailyProgress and reject SPK-covered items", async () => {
  const uploadDir = path.resolve(process.cwd(), "public/uploads/progress");
  fs.mkdirSync(uploadDir, { recursive: true });
  const filename = `progress-ns-test-${Date.now()}.jpg`;
  const filePath = path.join(uploadDir, filename);
  fs.writeFileSync(filePath, "dummy-ns");
  const photoUrl = `/uploads/progress/${filename}`;

  let isCovered = true;
  let storedPhotoUrls = [photoUrl];

  const mockPrisma = {
    rabItem: {
      findUnique: async ({ where }) => ({
        id: where.id,
        projectId: "proj-1",
        isHeaderOnly: false,
        timeSchedule: {
          startDate: new Date("2026-11-10T00:00:00.000Z"),
          endDate: new Date("2026-11-12T00:00:00.000Z"),
        },
      }),
    },
    spkContract: {
      findMany: async () =>
        isCovered
          ? [
              {
                id: "spk-1",
                projectId: "proj-1",
                spkNumber: "001/SPK",
                status: "DITANDATANGANI",
                snapshot: {
                  workScope: [{ poJasaItemId: "poj-1", rabItemId: "rab-1" }],
                },
              },
            ]
          : [],
    },
    purchaseOrderItem: { findMany: async () => [] },
    dailyProgressSubcon: { findMany: async () => [] },
    dailyProgress: {
      findMany: async () => [
        { date: new Date("2026-11-10T00:00:00.000Z"), progressPercent: 70, photoUrls: [] },
      ],
      upsert: async ({ create }) => ({ id: "dp-new", ...create }),
      findUnique: async () => ({
        id: "dp-1",
        rabItemId: "rab-1",
        date: new Date("2026-11-11T00:00:00.000Z"),
        photoUrls: storedPhotoUrls,
      }),
      update: async ({ data }) => {
        storedPhotoUrls = data.photoUrls;
        return { id: "dp-1", photoUrls: data.photoUrls };
      },
    },
  };

  const loaded = loadJoinOpnameSubconRouterWithPrisma(mockPrisma);
  try {
    // 1. Ditolak 403 jika item sudah terikat SPK Subcon aktif
    const resCovered = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/join-opname-subcon/non-subcon/rab-1/progress",
      body: { date: "2026-11-11", progressPercent: 20 },
    });
    assert.equal(resCovered.status, 403);

    // 2. Ditolak 400 jika total melebihi 100%
    isCovered = false;
    const resOver = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/join-opname-subcon/non-subcon/rab-1/progress",
      body: { date: "2026-11-11", progressPercent: 40 },
    });
    assert.equal(resOver.status, 400);
    assert.match(resOver.body.error, /100%/);

    // 3. Sukses simpan progress valid
    const resOk = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/join-opname-subcon/non-subcon/rab-1/progress",
      body: { date: "2026-11-11", progressPercent: 30 },
    });
    assert.equal(resOk.status, 200);
    assert.equal(resOk.body.data.progressPercent, 30);

    // 4. Delete photo menolak path traversal & sukses menghapus foto valid
    const resBadPath = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/join-opname-subcon/non-subcon/rab-1/progress/photo",
      body: { date: "2026-11-11", photoUrl: "/uploads/progress/../../secret.txt" },
    });
    assert.equal(resBadPath.status, 400);

    const resDelOk = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/join-opname-subcon/non-subcon/rab-1/progress/photo",
      body: { date: "2026-11-11", photoUrl },
    });
    assert.equal(resDelOk.status, 200);
    assert.deepEqual(resDelOk.body.data.photoUrls, []);

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(fs.existsSync(filePath), false);
  } finally {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    loaded.restore();
  }
});
