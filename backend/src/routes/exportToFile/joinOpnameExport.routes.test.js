"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Writable } = require("node:stream");
const ExcelJS = require("exceljs");

function loadClientExportRouterWithPrisma(routeFile, mockPrisma) {
  const prismaClientPath = require.resolve("@prisma/client");
  const pdfServicePath = require.resolve("../../services/joinOpnamePdfService");
  const routePath = require.resolve(routeFile);
  const oldPrismaClient = require.cache[prismaClientPath];
  const oldPdfService = require.cache[pdfServicePath];
  const oldRoute = require.cache[routePath];

  require.cache[prismaClientPath] = {
    id: prismaClientPath,
    filename: prismaClientPath,
    loaded: true,
    exports: {
      PrismaClient: function MockPrismaClient() {
        return mockPrisma;
      },
    },
  };
  delete require.cache[routePath];

  let capturedPdfPayload = null;
  if (routeFile.includes("joinOpnamePdf")) {
    const realPdfService = require(pdfServicePath);
    require.cache[pdfServicePath] = {
      id: pdfServicePath,
      filename: pdfServicePath,
      loaded: true,
      exports: {
        ...realPdfService,
        streamJoinOpnamePdf(payload, res) {
          capturedPdfPayload = payload;
          return realPdfService.streamJoinOpnamePdf(payload, res);
        },
      },
    };
  }

  const router = require(routePath);
  return {
    router,
    getCapturedPdfPayload: () => capturedPdfPayload,
    restore() {
      delete require.cache[routePath];
      if (oldRoute) require.cache[routePath] = oldRoute;
      if (oldPdfService) require.cache[pdfServicePath] = oldPdfService;
      else delete require.cache[pdfServicePath];
      if (oldPrismaClient) require.cache[prismaClientPath] = oldPrismaClient;
      else delete require.cache[prismaClientPath];
    },
  };
}

function invokeExportRouter(router, { url, query = {} }) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const headers = {};
    const res = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.from(chunk));
        cb();
      },
    });
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = (k, v) => {
      headers[k.toLowerCase()] = v;
    };
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.send = (payload) => {
      res.headersSent = true;
      resolve({ status: res.statusCode, headers, body: payload, buffer: Buffer.from(String(payload)) });
      return res;
    };
    res.on("finish", () => {
      if (!res.headersSent) {
        resolve({ status: res.statusCode, headers, buffer: Buffer.concat(chunks) });
      }
    });

    const req = {
      method: "GET",
      url,
      originalUrl: `/api/projects${url}`,
      query,
      headers: {},
    };
    router(req, res, (err) => {
      if (err) reject(err);
      else reject(new Error(`Route GET ${url} did not handle request`));
    });
  });
}

function buildMockPrisma() {
  const startDate = new Date("2026-11-01T00:00:00.000Z");
  return {
    project: {
      findUnique: async () => ({
        id: "proj-1",
        name: "Proyek Client RAP",
        location: "Surabaya",
        hspkPeriod: "2026",
        startDate,
        client: { name: "Client Uji" },
        workCategories: [],
      }),
    },
    rabGroup: {
      findMany: async () => [
        {
          id: "grp-1",
          name: "PEKERJAAN PERSIAPAN",
          items: [
            {
              id: "rab-1",
              name: "Item A",
              paymentUnit: "m2",
              volume: 10,
              rapTotalPrice: 500000,
              rapUnitPrice: 50000,
              rabTotalPrice: 1000000,
              rabUnitPrice: 100000,
              bvItem: { id: "bv-1", parentBvItemId: null },
              dailyProgress: [
                { date: new Date("2026-11-01T00:00:00.000Z"), progressPercent: 50, photoUrls: [] },
              ],
              timeSchedule: {
                startDate: new Date("2026-11-01T00:00:00.000Z"),
                endDate: new Date("2026-11-02T00:00:00.000Z"),
              },
            },
            {
              id: "rab-2",
              name: "Item B",
              paymentUnit: "m3",
              volume: 5,
              rapTotalPrice: 1500000,
              rapUnitPrice: 300000,
              rabTotalPrice: 1000000,
              rabUnitPrice: 200000,
              bvItem: { id: "bv-2", parentBvItemId: null },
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
    workSubCategory: {
      findMany: async () => [],
      findUnique: async () => null,
    },
  };
}

test("JO Client Excel export uses RAP unit/total prices and RAP-based weights", async () => {
  const loaded = loadClientExportRouterWithPrisma("./joinOpnameExcel.routes", buildMockPrisma());
  try {
    const res = await invokeExportRouter(loaded.router, {
      url: "/proj-1/join-opname/export/excel",
      query: { type: "daily", date: "2026-11-01" },
    });
    assert.equal(res.status, 200);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.buffer);
    const ws = wb.getWorksheet("General");
    assert.ok(ws, "General worksheet should exist");

    // Find Item A and Item B rows and GRAND TOTAL / TOTAL PROGRESS rows
    let rowA = null;
    let rowB = null;
    let grandTotalRow = null;
    let totalProgressRow = null;
    ws.eachRow((row) => {
      const nameVal = row.getCell(3).value;
      if (nameVal === "Item A") rowA = row;
      if (nameVal === "Item B") rowB = row;
      if (nameVal === "GRAND TOTAL") grandTotalRow = row;
      if (nameVal === "TOTAL PROGRESS") totalProgressRow = row;
    });

    assert.ok(rowA && rowB && grandTotalRow && totalProgressRow);
    // Item A: rapUnitPrice=50000, rapTotalPrice=500000, weight=25% (0.25), daily bobot=0.125
    assert.equal(rowA.getCell(7).value, 50000);
    assert.equal(rowA.getCell(8).value, 500000);
    assert.equal(rowA.getCell(9).value, 0.25);
    assert.equal(rowA.getCell(11).value, 0.125);

    // Item B: rapUnitPrice=300000, rapTotalPrice=1500000, weight=75% (0.75), daily bobot=0.75
    assert.equal(rowB.getCell(7).value, 300000);
    assert.equal(rowB.getCell(8).value, 1500000);
    assert.equal(rowB.getCell(9).value, 0.75);
    assert.equal(rowB.getCell(11).value, 0.75);

    // Grand total RAP = 2,000,000; overall accumulated bobot = 0.25*0.5 + 0.75*1.0 = 0.875
    assert.equal(grandTotalRow.getCell(8).value, 2000000);
    assert.equal(totalProgressRow.getCell(11).value, 0.875);
    assert.equal(totalProgressRow.getCell(13).value, 0.875);
  } finally {
    loaded.restore();
  }
});

test("JO Client PDF export calculates item weights from RAP total price", async () => {
  const loaded = loadClientExportRouterWithPrisma("./joinOpnamePdf.routes", buildMockPrisma());
  try {
    const res = await invokeExportRouter(loaded.router, {
      url: "/proj-1/join-opname/export/pdf",
      query: { type: "daily", date: "2026-11-01" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.buffer.slice(0, 4).toString("utf8"), "%PDF");

    const payload = loaded.getCapturedPdfPayload();
    assert.ok(payload);
    assert.equal(payload.categories.length, 1);
    const items = payload.categories[0].items;
    assert.equal(items.length, 2);
    assert.equal(items[0].name, "Item A");
    assert.equal(items[0].weight, 25);
    assert.equal(items[1].name, "Item B");
    assert.equal(items[1].weight, 75);
  } finally {
    loaded.restore();
  }
});
