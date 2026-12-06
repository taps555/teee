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

test("GET /projects/:projectId/join-opname hides price, weight, rekapProgress, status on parent with children, and shows on child and parent without children", async () => {
  const startDate = new Date("2026-11-01T00:00:00.000Z");
  const mockPrisma = {
    project: {
      findUnique: async () => ({ id: "proj-1", name: "Test Project", startDate }),
    },
    rabGroup: {
      findMany: async () => [
        {
          id: "grp-1",
          name: "PEKERJAAN PERSIAPAN",
          items: [
            {
              id: "rab-parent-with-child",
              name: "Pekerjaan Induk Punya Anak",
              paymentUnit: "ls",
              volume: 1,
              rapTotalPrice: 0,
              rapUnitPrice: 0,
              rabTotalPrice: 0,
              rabUnitPrice: 0,
              groupId: "grp-1",
              parentId: null,
              bvItem: { id: "bv-parent-1", parentBvItemId: null },
              dailyProgress: [],
              timeSchedule: null,
            },
            {
              id: "rab-child-1",
              name: "Pekerjaan Anak 1",
              paymentUnit: "m2",
              volume: 10,
              rapTotalPrice: 500000,
              rapUnitPrice: 50000,
              rabTotalPrice: 1000000,
              rabUnitPrice: 100000,
              groupId: "grp-1",
              parentId: null,
              bvItem: { id: "bv-child-1", parentBvItemId: "bv-parent-1" },
              dailyProgress: [
                { date: new Date("2026-11-01T00:00:00.000Z"), progressPercent: 50, photoUrls: [] },
              ],
              timeSchedule: {
                startDate: new Date("2026-11-01T00:00:00.000Z"),
                endDate: new Date("2026-11-02T00:00:00.000Z"),
              },
            },
            {
              id: "rab-standalone-parent",
              name: "Pekerjaan Induk Tanpa Anak",
              paymentUnit: "m3",
              volume: 5,
              rapTotalPrice: 1500000,
              rapUnitPrice: 300000,
              rabTotalPrice: 1000000,
              rabUnitPrice: 200000,
              groupId: "grp-1",
              parentId: null,
              bvItem: { id: "bv-standalone", parentBvItemId: null },
              dailyProgress: [
                { date: new Date("2026-11-01T00:00:00.000Z"), progressPercent: 100, photoUrls: [] },
              ],
              timeSchedule: {
                startDate: new Date("2026-11-01T00:00:00.000Z"),
                endDate: new Date("2026-11-02T00:00:00.000Z"),
              },
            },
          ],
          children: [],
        },
      ],
    },
    rabItem: {
      findMany: async () => [],
    },
    timeSchedule: {
      aggregate: async () => ({
        _max: { endDate: new Date("2026-11-02T00:00:00.000Z") },
      }),
    },
  };

  const loaded = loadJoinOpnameRouterWithPrisma(mockPrisma);
  try {
    const res = await invokeRouter(loaded.router, {
      method: "GET",
      url: "/projects/proj-1/join-opname",
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.items.length, 3);

    const [parentWithChild, childItem, standaloneParent] = res.body.items;

    // Parent WITH children: semua kolom angka/satuan/status null
    assert.equal(parentWithChild.hasChildren, true);
    assert.equal(parentWithChild.paymentUnit, null);
    assert.equal(parentWithChild.volume, null);
    assert.equal(parentWithChild.rapTotalPrice, null);
    assert.equal(parentWithChild.satuanHarga, null);
    assert.equal(parentWithChild.weight, null);
    assert.equal(parentWithChild.rekapProgress, null);
    assert.equal(parentWithChild.status, null);

    // Child item: tampil normal + active late karena belum 100% lewat 2026-11-02 (50% = ON PROGRESS)
    assert.equal(childItem.hasChildren, false);
    assert.equal(childItem.isChild, true);
    assert.equal(childItem.paymentUnit, "m2");
    assert.equal(childItem.volume, 10);
    assert.equal(childItem.rapTotalPrice, 500000);
    assert.equal(childItem.satuanHarga, 50000);
    assert.equal(childItem.weight, 25);
    assert.equal(childItem.dailyBreakdown[0].bobot, 12.5);
    assert.equal(childItem.rekapProgress, 50);
    assert.equal(childItem.status, "ON PROGRESS");
    assert.equal(childItem.isActiveLate, true);

    // Parent WITHOUT children: tetap tampil normal
    assert.equal(standaloneParent.hasChildren, false);
    assert.equal(standaloneParent.isChild, false);
    assert.equal(standaloneParent.paymentUnit, "m3");
    assert.equal(standaloneParent.volume, 5);
    assert.equal(standaloneParent.rapTotalPrice, 1500000);
    assert.equal(standaloneParent.satuanHarga, 300000);
    assert.equal(standaloneParent.weight, 75);
    assert.equal(standaloneParent.dailyBreakdown[0].bobot, 75);
    assert.equal(standaloneParent.rekapProgress, 100);
    assert.equal(standaloneParent.status, "SELESAI");
    assert.equal(standaloneParent.isLate, false);
  } finally {
    loaded.restore();
  }
});

test("GET /projects/:projectId/join-opname expands days for early/late progress and sets timingTag + SELESAI (TELAT)", async () => {
  const startDate = new Date("2026-11-10T00:00:00.000Z");
  const mockPrisma = {
    project: {
      findUnique: async () => ({ id: "proj-2", name: "Early Late Project", startDate }),
    },
    rabGroup: {
      findMany: async () => [
        {
          id: "grp-1",
          name: "PEKERJAAN SIPIL",
          items: [
            {
              id: "rab-early-item",
              name: "Item Awal",
              paymentUnit: "m2",
              volume: 10,
              rapTotalPrice: 500000,
              rapUnitPrice: 50000,
              rabTotalPrice: 1000000,
              rabUnitPrice: 100000,
              groupId: "grp-1",
              parentId: null,
              bvItem: { id: "bv-early", parentBvItemId: null },
              dailyProgress: [
                { date: new Date("2026-11-08T00:00:00.000Z"), progressPercent: 25, photoUrls: [] },
              ],
              timeSchedule: {
                startDate: new Date("2026-11-10T00:00:00.000Z"),
                endDate: new Date("2026-11-12T00:00:00.000Z"),
              },
            },
            {
              id: "rab-completed-late",
              name: "Item Selesai Telat",
              paymentUnit: "m2",
              volume: 10,
              rapTotalPrice: 500000,
              rapUnitPrice: 50000,
              rabTotalPrice: 1000000,
              rabUnitPrice: 100000,
              groupId: "grp-1",
              parentId: null,
              bvItem: { id: "bv-late", parentBvItemId: null },
              dailyProgress: [
                { date: new Date("2026-11-11T00:00:00.000Z"), progressPercent: 60, photoUrls: [] },
                { date: new Date("2026-11-14T00:00:00.000Z"), progressPercent: 40, photoUrls: [] },
              ],
              timeSchedule: {
                startDate: new Date("2026-11-10T00:00:00.000Z"),
                endDate: new Date("2026-11-12T00:00:00.000Z"),
              },
            },
          ],
          children: [],
        },
      ],
    },
    rabItem: { findMany: async () => [] },
    timeSchedule: {
      aggregate: async () => ({
        _min: { startDate: new Date("2026-11-10T00:00:00.000Z") },
        _max: { endDate: new Date("2026-11-12T00:00:00.000Z") },
      }),
    },
  };

  const loaded = loadJoinOpnameRouterWithPrisma(mockPrisma);
  try {
    const res = await invokeRouter(loaded.router, {
      method: "GET",
      url: "/projects/proj-2/join-opname",
    });

    assert.equal(res.status, 200);
    // Rentang hari harus mencakup 2026-11-08 (early) sampai minimal 2026-11-14 (late)
    const dayKeys = res.body.days.map((d) => new Date(d.date).toISOString().slice(0, 10));
    assert.equal(dayKeys[0], "2026-11-08");
    assert.ok(dayKeys.includes("2026-11-14"));

    const [earlyItem, completedLateItem] = res.body.items;
    assert.equal(earlyItem.isEarly, true);
    assert.deepEqual(earlyItem.earlyDates, ["2026-11-08"]);
    assert.equal(earlyItem.dailyBreakdown[0].timingTag, "EARLY");
    assert.equal(earlyItem.progressEntries["2026-11-08"].percent, 25);

    assert.equal(completedLateItem.isCompletedLate, true);
    assert.equal(completedLateItem.status, "SELESAI (TELAT)");
    assert.deepEqual(completedLateItem.lateDates, ["2026-11-14"]);
    const lateBreakdown = completedLateItem.dailyBreakdown.find(
      (d) => new Date(d.date).toISOString().slice(0, 10) === "2026-11-14",
    );
    assert.equal(lateBreakdown.timingTag, "LATE");
  } finally {
    loaded.restore();
  }
});

test("PUT /rab-items/:id/progress rejects new entry after TS endDate when item already reached 100% by endDate", async () => {
  const mockPrisma = {
    rabItem: {
      findUnique: async () => ({
        id: "rab-1",
        timeSchedule: {
          startDate: new Date("2026-11-10T00:00:00.000Z"),
          endDate: new Date("2026-11-12T00:00:00.000Z"),
        },
      }),
    },
    dailyProgress: {
      findMany: async () => [
        { date: new Date("2026-11-12T00:00:00.000Z"), progressPercent: 100, photoUrls: [] },
      ],
    },
  };

  const loaded = loadJoinOpnameRouterWithPrisma(mockPrisma);
  try {
    const res = await invokeRouter(loaded.router, {
      method: "PUT",
      url: "/rab-items/rab-1/progress",
      body: { date: "2026-11-15", progressPercent: 0 },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /100%/);
  } finally {
    loaded.restore();
  }
});
