"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function loadJoinOpnameRouterWithPrisma(mockPrisma) {
  const prismaPath = require.resolve("../../lib/prisma");
  const routePath = require.resolve("./joinOpname.routes");
  const oldPrisma = require.cache[prismaPath];
  const oldRoute = require.cache[routePath];

  require.cache[prismaPath] = {
    id: prismaPath,
    filename: prismaPath,
    loaded: true,
    exports: mockPrisma,
  };
  delete require.cache[routePath];

  const router = require(routePath);
  return {
    router,
    restore() {
      delete require.cache[routePath];
      if (oldRoute) require.cache[routePath] = oldRoute;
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

test("DELETE /rab-items/:id/progress/photo returns 400 when date or photoUrl missing", async () => {
  const loaded = loadJoinOpnameRouterWithPrisma({});
  try {
    const res1 = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/rab-items/item-1/progress/photo",
      body: { date: "2026-11-26" },
    });
    assert.equal(res1.status, 400);

    const res2 = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/rab-items/item-1/progress/photo",
      body: { photoUrl: "/uploads/progress/test.jpg" },
    });
    assert.equal(res2.status, 400);
  } finally {
    loaded.restore();
  }
});

test("DELETE /rab-items/:id/progress/photo returns 400 for invalid date or unsafe photoUrl", async () => {
  const loaded = loadJoinOpnameRouterWithPrisma({});
  try {
    const badDate = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/rab-items/item-1/progress/photo",
      body: {
        date: "not-a-date",
        photoUrl: "/uploads/progress/test.jpg",
      },
    });
    assert.equal(badDate.status, 400);

    const traversal = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/rab-items/item-1/progress/photo",
      body: {
        date: "2026-11-26",
        photoUrl: "/uploads/progress/../../secret.txt",
      },
    });
    assert.equal(traversal.status, 400);

    const wrongPrefix = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/rab-items/item-1/progress/photo",
      body: {
        date: "2026-11-26",
        photoUrl: "/uploads/surveys/test.jpg",
      },
    });
    assert.equal(wrongPrefix.status, 400);
  } finally {
    loaded.restore();
  }
});

test("DELETE /rab-items/:id/progress/photo returns 404 when progress or photoUrl not found", async () => {
  let mode = "no-progress";
  const mockPrisma = {
    dailyProgress: {
      findUnique: async () => {
        if (mode === "no-progress") return null;
        return {
          id: "dp-1",
          rabItemId: "item-1",
          date: new Date("2026-11-26T00:00:00.000Z"),
          photoUrls: ["/uploads/progress/other.jpg"],
        };
      },
    },
  };
  const loaded = loadJoinOpnameRouterWithPrisma(mockPrisma);
  try {
    const res1 = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/rab-items/item-1/progress/photo",
      body: {
        date: "2026-11-26",
        photoUrl: "/uploads/progress/test.jpg",
      },
    });
    assert.equal(res1.status, 404);

    mode = "no-photo";
    const res2 = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/rab-items/item-1/progress/photo",
      body: {
        date: "2026-11-26",
        photoUrl: "/uploads/progress/test.jpg",
      },
    });
    assert.equal(res2.status, 404);
  } finally {
    loaded.restore();
  }
});

test("DELETE /rab-items/:id/progress/photo removes photoUrl from DB and unlinks file on disk", async () => {
  const uploadDir = path.resolve(process.cwd(), "public/uploads/progress");
  fs.mkdirSync(uploadDir, { recursive: true });
  const filename = `progress-test-${Date.now()}.jpg`;
  const filePath = path.join(uploadDir, filename);
  fs.writeFileSync(filePath, "dummy-image");
  const targetUrl = `/uploads/progress/${filename}`;
  const keptUrl = "/uploads/progress/progress-keep.jpg";

  let updatedData = null;
  let capturedWhere = null;

  const mockPrisma = {
    dailyProgress: {
      findUnique: async ({ where }) => {
        capturedWhere = where;
        return {
          id: "dp-1",
          rabItemId: "item-1",
          date: new Date("2026-11-26T00:00:00.000Z"),
          progressPercent: 50,
          photoUrls: [targetUrl, keptUrl],
        };
      },
      update: async ({ where, data }) => {
        updatedData = { where, data };
        return {
          id: "dp-1",
          rabItemId: "item-1",
          date: new Date("2026-11-26T00:00:00.000Z"),
          progressPercent: 50,
          photoUrls: data.photoUrls,
        };
      },
    },
  };

  const loaded = loadJoinOpnameRouterWithPrisma(mockPrisma);
  try {
    const res = await invokeRouter(loaded.router, {
      method: "DELETE",
      url: "/rab-items/item-1/progress/photo",
      body: {
        date: "2026-11-26",
        photoUrl: targetUrl,
      },
    });

    assert.equal(res.status, 200);
    assert.deepEqual(capturedWhere, {
      rabItemId_date: {
        rabItemId: "item-1",
        date: new Date("2026-11-26T00:00:00.000Z"),
      },
    });
    assert.deepEqual(updatedData, {
      where: { id: "dp-1" },
      data: { photoUrls: [keptUrl] },
    });
    assert.deepEqual(res.body.data.photoUrls, [keptUrl]);

    // Wait briefly for async fs.unlink callback
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(fs.existsSync(filePath), false);
  } finally {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    loaded.restore();
  }
});
