"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const SECRET_KEY = process.env.JWT_SECRET || "rahasia_super_aman_123";

function makeToken(role, id = `user-${role.toLowerCase()}`) {
  return jwt.sign({ id, userId: id, role, name: role }, SECRET_KEY);
}

function loadRouteWithPrisma(routeModulePath, mockPrisma) {
  const prismaPath = require.resolve("../../lib/prisma");
  const resolvedRoute = require.resolve(routeModulePath);
  const oldPrisma = require.cache[prismaPath];
  const oldRoute = require.cache[resolvedRoute];

  require.cache[prismaPath] = { id: prismaPath, filename: prismaPath, loaded: true, exports: mockPrisma };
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

test("GET /projects/:projectId/rab-groups preserves selling fields for ADMIN and OWNER, redacts for PERENCANA", async () => {
  const mockPrisma = {
    project: {
      findUnique: async () => ({ ohDefinitions: null }),
    },
    rabGroup: {
      findMany: async () => [
        {
          id: "grp-1",
          name: "Persiapan",
          parentId: null,
          order: 0,
          _count: { bvItems: 0 },
          items: [
            {
              id: "item-1",
              name: "Pembersihan",
              rapUnitPrice: 100000,
              rapTotalPrice: 200000,
              rabUnitPrice: 125000,
              rabTotalPrice: 250000,
              _count: { components: 0 },
              workCategory: null,
              workSubCategory: null,
            },
          ],
        },
      ],
    },
  };

  const loaded = loadRouteWithPrisma("./rabGrub.routes", mockPrisma);
  try {
    for (const role of ["OWNER", "ADMIN"]) {
      const res = await invokeRouter(loaded.router, {
        method: "GET",
        url: "/projects/proj-1/rab-groups",
        role,
      });
      assert.equal(res.status, 200);
      assert.equal(res.body[0].items[0].rabUnitPrice, 125000);
      assert.equal(res.body[0].items[0].rabTotalPrice, 250000);
    }

    const perencanaRes = await invokeRouter(loaded.router, {
      method: "GET",
      url: "/projects/proj-1/rab-groups",
      role: "PERENCANA",
    });
    assert.equal(perencanaRes.status, 200);
    assert.equal(perencanaRes.body[0].items[0].rabUnitPrice, undefined);
    assert.equal(perencanaRes.body[0].items[0].rabTotalPrice, undefined);
  } finally {
    loaded.restore();
  }
});

test("GET /projects/:projectId/rab-items/view?mode=RAB allows ADMIN and OWNER, rejects PERENCANA", async () => {
  const mockPrisma = {
    project: {
      findUnique: async () => ({
        id: "proj-1",
        name: "Proyek Uji",
        client: null,
        workCategories: [],
      }),
    },
    rabGroup: {
      findMany: async () => [],
    },
  };

  const loaded = loadRouteWithPrisma("../exportToFile/rabView.routes", mockPrisma);
  try {
    for (const role of ["OWNER", "ADMIN"]) {
      const res = await invokeRouter(loaded.router, {
        method: "GET",
        url: "/projects/proj-1/rab-items/view",
        query: { mode: "RAB" },
        role,
      });
      assert.equal(res.status, 200);
      assert.equal(typeof res.body, "string");
    }

    const perencanaRes = await invokeRouter(loaded.router, {
      method: "GET",
      url: "/projects/proj-1/rab-items/view",
      query: { mode: "RAB" },
      role: "PERENCANA",
    });
    assert.equal(perencanaRes.status, 403);
  } finally {
    loaded.restore();
  }
});

test("POST sync-finance and cancel-finance allow ADMIN with same permissions as OWNER", async () => {
  const mockPrisma = {
    project: {
      findUnique: async () => ({ id: "proj-1", rabStatus: "DRAFT", rabItems: [] }),
    },
    $transaction: async (fn) =>
      fn({
        materialRequest: {
          findMany: async () => [],
          create: async () => ({ id: "mr-1", items: [] }),
        },
        materialRequestItem: {
          create: async () => ({}),
          update: async () => ({}),
          deleteMany: async () => ({}),
        },
        project: {
          update: async () => ({}),
        },
      }),
  };

  const loaded = loadRouteWithPrisma("./rab.routes", mockPrisma);
  try {
    const syncRes = await invokeRouter(loaded.router, {
      method: "POST",
      url: "/projects/proj-1/sync-finance",
      role: "ADMIN",
    });
    assert.equal(syncRes.status, 200);

    mockPrisma.project.findUnique = async () => ({ id: "proj-1", rabStatus: "LOCKED" });
    const cancelRes = await invokeRouter(loaded.router, {
      method: "POST",
      url: "/projects/proj-1/cancel-finance",
      role: "ADMIN",
    });
    assert.equal(cancelRes.status, 200);
  } finally {
    loaded.restore();
  }
});

test("attachSellingAccess fail-closed fallback still grants canSeeSelling to ADMIN", async () => {
  const { attachSellingAccess } = require("../../middleware/moduleAccess");
  const req = { user: { id: "u-admin", role: "ADMIN" } };
  let nextCalled = false;
  await attachSellingAccess(req, {}, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
  assert.equal(req.user.canSeeSelling, true);
});
