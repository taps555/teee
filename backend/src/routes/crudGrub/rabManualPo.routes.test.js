"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const SECRET_KEY = process.env.JWT_SECRET || "rahasia_super_aman_123";

function makeToken(role = "OWNER", id = "user-owner") {
  return jwt.sign({ id, userId: id, role, name: role }, SECRET_KEY);
}

function loadRouteWithPrisma(routeModulePath, mockPrisma) {
  const prismaPath = require.resolve("../../lib/prisma");
  const resolvedRoute = require.resolve(routeModulePath);
  const oldPrisma = require.cache[prismaPath];
  const oldRoute = require.cache[resolvedRoute];

  require.cache[prismaPath] = {
    id: prismaPath,
    filename: prismaPath,
    loaded: true,
    exports: mockPrisma,
  };
  delete require.cache[resolvedRoute];

  const router = require(resolvedRoute);
  return {
    router,
    restore() {
      delete require.cache[resolvedRoute];
      if (oldRoute) require.cache[resolvedRoute] = oldRoute;
      if (oldPrisma) require.cache[prismaPath] = oldPrisma;
      else delete require.cache[prismaPath];
    },
  };
}

function invokeRouter(router, { method = "GET", url = "/", query = {}, body = {}, role = "OWNER" }) {
  return new Promise((resolve, reject) => {
    const req = {
      method,
      url,
      path: url.split("?")[0],
      originalUrl: `/api${url}`,
      query,
      body,
      headers: {
        authorization: `Bearer ${makeToken(role)}`,
      },
    };
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(key, value) {
        this.headers[key] = value;
      },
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

function makeBaseRabItem(overrides = {}) {
  return {
    id: "rab-1",
    projectId: "proj-1",
    name: "Pekerjaan Manual",
    paymentUnit: "ls",
    volume: 2,
    rapUnitPrice: 100000,
    rapTotalPrice: 200000,
    rabUnitPrice: 100000,
    rabTotalPrice: 200000,
    overheadPercent: 0,
    operationalPercent: 0,
    wastePercent: 0,
    profitPercent: 0,
    ohComponents: [],
    isByOwner: false,
    isStip: false,
    isHeaderOnly: false,
    manualPoTarget: null,
    sourceJobTypeId: null,
    components: [],
    ...overrides,
  };
}

test("PUT /rab-items/:id requires manualPoTarget for manual price save and persists JASA/MATERIAL", async () => {
  let lastUpdateData = null;
  const mockPrisma = {
    rabItem: {
      findUnique: async () => makeBaseRabItem(),
      findMany: async () => [],
      count: async () => 0,
      update: async ({ data }) => {
        lastUpdateData = data;
        return makeBaseRabItem(data);
      },
    },
    rabItemComponent: {
      count: async () => 0,
    },
    project: {
      findUnique: async () => ({ id: "proj-1", rabStatus: "DRAFT", ohDefinitions: [] }),
      update: async () => ({}),
    },
    purchaseOrderItem: { findMany: async () => [] },
    spkContract: { findMany: async () => [] },
    bvRabChangeHistory: { create: async () => ({}) },
    $transaction: async (fn) => fn(mockPrisma),
  };

  const loaded = loadRouteWithPrisma("./rab.routes", mockPrisma);
  try {
    const missingTargetRes = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/rab-items/rab-1",
      body: { rapUnitPrice: 250000 },
    });
    assert.equal(missingTargetRes.status, 400);
    assert.match(missingTargetRes.body.error, /target PO/i);

    const jasaRes = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/rab-items/rab-1",
      body: { rapUnitPrice: 250000, manualPoTarget: "JASA" },
    });
    assert.equal(jasaRes.status, 200);
    assert.equal(lastUpdateData.manualPoTarget, "JASA");
    assert.equal(lastUpdateData.rapUnitPrice, 250000);
  } finally {
    loaded.restore();
  }
});

test("PUT /rab-items/:id rejects edits when rabStatus is LOCKED or item has active PO", async () => {
  let rabStatus = "LOCKED";
  let activePoItems = [];
  const mockPrisma = {
    rabItem: {
      findUnique: async () => makeBaseRabItem(),
      count: async () => 0,
    },
    project: {
      findUnique: async () => ({ id: "proj-1", rabStatus, ohDefinitions: null }),
    },
    purchaseOrderItem: {
      findMany: async () => activePoItems,
    },
    spkContract: { findMany: async () => [] },
  };

  const loaded = loadRouteWithPrisma("./rab.routes", mockPrisma);
  try {
    const lockedRes = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/rab-items/rab-1",
      body: { rapUnitPrice: 300000, manualPoTarget: "MATERIAL" },
    });
    assert.equal(lockedRes.status, 409);
    assert.match(lockedRes.body.error, /Batal Kirim Finance/i);

    rabStatus = "DRAFT";
    activePoItems = [
      {
        id: "poi-1",
        rabItemId: "rab-1",
        description: "Pekerjaan Manual",
        purchaseOrder: { id: "po-1", poNumber: "POJ-001", status: "APPROVED", kategoriPO: "JASA" },
        materialRequest: null,
      },
    ];
    const activePoRes = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/rab-items/rab-1",
      body: { rapUnitPrice: 300000, manualPoTarget: "MATERIAL" },
    });
    assert.equal(activePoRes.status, 409);
    assert.match(activePoRes.body.error, /POJ-001/);
  } finally {
    loaded.restore();
  }
});

test("POST /projects/:projectId/sync-finance splits manual MATERIAL vs JASA and deletes switched stale MR items", async () => {
  const createdMr = [];
  let deletedIds = [];
  const mockPrisma = {
    project: {
      findUnique: async () => ({
        id: "proj-1",
        discipline: "SIPIL",
        rabItems: [
          makeBaseRabItem({
            id: "rab-mat",
            name: "Pasir Urug",
            paymentUnit: "m3",
            volume: 5,
            rapUnitPrice: 120000,
            rabUnitPrice: 150000,
            manualPoTarget: "MATERIAL",
            children: [],
          }),
          makeBaseRabItem({
            id: "rab-jasa",
            name: "Jasa Borongan",
            paymentUnit: "ls",
            volume: 1,
            rapUnitPrice: 500000,
            rabUnitPrice: 600000,
            manualPoTarget: "JASA",
            children: [],
          }),
        ],
      }),
      update: async () => ({}),
    },
    materialRequest: {
      findMany: async () => [
        {
          id: "mr-hdr",
          items: [
            {
              id: "mri-old-jasa",
              rabItemId: "rab-jasa",
              itemName: "Jasa Borongan",
              unit: "ls",
              groupName: "Lainnya",
              jobName: "Jasa Borongan",
              orderedVolume: 0,
              _count: { poItems: 0, permintaanHabisPakai: 0 },
            },
          ],
        },
      ],
    },
    materialRequestItem: {
      create: async ({ data }) => {
        createdMr.push(data);
        return data;
      },
      update: async () => ({}),
      deleteMany: async ({ where }) => {
        deletedIds = where.id.in;
        return { count: deletedIds.length };
      },
    },
    $transaction: async (fn) => fn(mockPrisma),
  };

  const loaded = loadRouteWithPrisma("./rab.routes", mockPrisma);
  try {
    const res = await invokeRouter(loaded.router, {
      method: "POST",
      url: "/projects/proj-1/sync-finance",
      role: "OWNER",
    });
    assert.equal(res.status, 200);
    assert.equal(createdMr.length, 1);
    assert.equal(createdMr[0].rabItemId, "rab-mat");
    assert.equal(createdMr[0].pricePerUnit, 120000);
    assert.deepEqual(deletedIds, ["mri-old-jasa"]);
  } finally {
    loaded.restore();
  }
});

test("POST /po-jasa/rap-plan gates items behind rabStatus === LOCKED and includes manual JASA items", async () => {
  let rabStatus = "DRAFT";
  const mockPrisma = {
    project: {
      findUnique: async () => ({ id: "proj-1", rabStatus }),
    },
    rabItem: {
      findMany: async () => [
        makeBaseRabItem({
          id: "rab-jasa",
          name: "Jasa Borongan Manual",
          manualPoTarget: "JASA",
          rapUnitPrice: 400000,
          volume: 3,
        }),
      ],
    },
    rabItemComponent: {
      findMany: async () => [],
    },
  };

  const loaded = loadRouteWithPrisma("./finance.routes", mockPrisma);
  try {
    const draftRes = await invokeRouter(loaded.router, {
      method: "POST",
      url: "/po-jasa/rap-plan",
      body: { projectId: "proj-1" },
    });
    assert.equal(draftRes.status, 200);
    assert.equal(draftRes.body.locked, false);
    assert.equal(draftRes.body.items.length, 0);

    rabStatus = "LOCKED";
    const lockedRes = await invokeRouter(loaded.router, {
      method: "POST",
      url: "/po-jasa/rap-plan",
      body: { projectId: "proj-1" },
    });
    assert.equal(lockedRes.status, 200);
    assert.equal(lockedRes.body.locked, true);
    assert.equal(lockedRes.body.items.length, 1);
    assert.equal(lockedRes.body.items[0].rabItemId, "rab-jasa");
    assert.equal(lockedRes.body.items[0].rapPrice, 400000);
  } finally {
    loaded.restore();
  }
});
