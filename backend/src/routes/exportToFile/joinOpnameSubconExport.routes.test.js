"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Writable } = require("node:stream");
const ExcelJS = require("exceljs");

function loadExportRouterWithPrisma(routeFile, mockPrisma) {
  const prismaPath = require.resolve("../../lib/prisma");
  const servicePath = require.resolve("../../services/joinOpnameSubconService");
  const routePath = require.resolve(routeFile);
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
    res.type = (val) => {
      headers["content-type"] = val;
      return res;
    };
    res.json = (payload) => {
      res.headersSent = true;
      resolve({ status: res.statusCode, headers, json: payload, buffer: Buffer.alloc(0) });
      return res;
    };
    res.send = (payload) => {
      res.headersSent = true;
      const buffer = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
      resolve({ status: res.statusCode, headers, body: payload, buffer });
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

function buildMockPrisma({ unlocked = true } = {}) {
  return {
    project: {
      findUnique: async () => ({
        id: "proj-1",
        name: "Proyek Export Uji",
        location: "Surabaya",
        hspkPeriod: "2026",
        startDate: new Date("2026-11-01T00:00:00.000Z"),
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
              ],
            },
          },
        ],
      }),
    },
    spkContract: {
      findMany: async () =>
        unlocked
          ? [
              {
                id: "spk-mep-1",
                projectId: "proj-1",
                type: "SUBCON",
                status: "DITANDATANGANI",
                spkNumber: "001/SPK/010/011/DJP/2026",
                contractValue: 1000000,
                partyData: { secondParty: { name: "CV. Listrik Jaya" } },
                snapshot: {
                  workScope: [
                    {
                      poJasaItemId: "poj-1",
                      rabItemId: "rab-1",
                      workCategoryId: "cat-mep",
                      workSubCategoryId: "sub-listrik",
                      contractorName: "CV. Listrik Jaya",
                      name: "Instalasi Panel",
                      unit: "unit",
                      volume: 2,
                      unitPrice: 500000,
                      totalPrice: 1000000,
                    },
                  ],
                },
              },
            ]
          : [],
    },
    purchaseOrderItem: {
      findMany: async () => [],
    },
    rabItem: {
      findMany: async () => [
        {
          id: "rab-1",
          name: "Instalasi Panel",
          order: 1,
          group: { id: "grp-1", name: "PEKERJAAN MEP", order: 1, parent: null },
          workCategory: { id: "cat-mep", code: "MEP", name: "MEP" },
          workSubCategory: { id: "sub-listrik", code: "LISTRIK", name: "Listrik" },
          timeSchedule: {
            startDate: new Date("2026-11-01T00:00:00.000Z"),
            endDate: new Date("2026-11-05T00:00:00.000Z"),
          },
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
}

test("JO Subcon Excel export skips General and locked categories, writes unlocked category & subcategory sheets with Subcon info", async () => {
  const loadedLocked = loadExportRouterWithPrisma(
    "./joinOpnameSubconExcel.routes",
    buildMockPrisma({ unlocked: false }),
  );
  try {
    const resLocked = await invokeExportRouter(loadedLocked.router, {
      url: "/proj-1/join-opname-subcon/export/excel",
      query: { type: "daily", date: "2026-11-01" },
    });
    assert.equal(resLocked.status, 403);
    assert.match(resLocked.json.error, /belum di tandatangani/);
  } finally {
    loadedLocked.restore();
  }

  const loaded = loadExportRouterWithPrisma(
    "./joinOpnameSubconExcel.routes",
    buildMockPrisma({ unlocked: true }),
  );
  try {
    const res = await invokeExportRouter(loaded.router, {
      url: "/proj-1/join-opname-subcon/export/excel",
      query: { type: "daily", date: "2026-11-01" },
    });
    assert.equal(res.status, 200);
    assert.match(
      res.headers["content-disposition"],
      /Join_Opname_Subcon_Proyek_Export_Uji_HARIAN_01-11-2026\.xlsx/,
    );

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.buffer);
    const sheetNames = wb.worksheets.map((ws) => ws.name);
    assert.deepEqual(sheetNames, ["MEP", "MEP - LISTRIK"]);

    const mepSheet = wb.getWorksheet("MEP");
    assert.equal(
      mepSheet.getCell("D1").value,
      "LAPORAN HARIAN - JOIN OPNAME SUBCON MEP",
    );
    assert.match(
      String(mepSheet.getCell("F5").value),
      /CV\. Listrik Jaya \(001\/SPK\/010\/011\/DJP\/2026\)/,
    );
    assert.equal(mepSheet.getCell("D9").value, "SUBCON / NO. SPK");
    assert.equal(
      mepSheet.getCell("D13").value,
      "CV. Listrik Jaya (001/SPK/010/011/DJP/2026)",
    );
    assert.equal(mepSheet.getCell("H13").value, 1000000);
  } finally {
    loaded.restore();
  }
});

test("JO Subcon PDF export rejects locked category and streams valid PDF for unlocked category", async () => {
  const loaded = loadExportRouterWithPrisma(
    "./joinOpnameSubconPdf.routes",
    buildMockPrisma({ unlocked: true }),
  );
  try {
    const resLocked = await invokeExportRouter(loaded.router, {
      url: "/proj-1/join-opname-subcon/export/pdf",
      query: { workCategoryId: "cat-sipil", type: "daily", date: "2026-11-01" },
    });
    assert.equal(resLocked.status, 403);
    assert.match(resLocked.json.error, /belum di tandatangani/);

    const resOk = await invokeExportRouter(loaded.router, {
      url: "/proj-1/join-opname-subcon/export/pdf",
      query: { workCategoryId: "cat-mep", type: "daily", date: "2026-11-01" },
    });
    assert.equal(resOk.status, 200);
    assert.equal(resOk.headers["content-type"], "application/pdf");
    assert.match(
      resOk.headers["content-disposition"],
      /Join_Opname_Subcon_Proyek_Export_Uji_MEP_HARIAN_01-11-2026\.pdf/,
    );
    assert.equal(resOk.buffer.subarray(0, 5).toString("utf8"), "%PDF-");
  } finally {
    loaded.restore();
  }
});

test("JO Subcon PDF previewTicket=1 returns ticket URL and serves inline PDF with Subcon filename", async () => {
  const { clearPdfPreviewStore } = require("../../services/pdfPreviewStore");
  clearPdfPreviewStore();
  const loaded = loadExportRouterWithPrisma(
    "./joinOpnameSubconPdf.routes",
    buildMockPrisma({ unlocked: true }),
  );
  const previewRouter = require("./pdfPreview.routes");
  try {
    const ticketRes = await invokeExportRouter(loaded.router, {
      url: "/proj-1/join-opname-subcon/export/pdf",
      query: { workCategoryId: "cat-mep", type: "daily", date: "2026-11-01", previewTicket: "1" },
    });
    assert.equal(ticketRes.status, 200);
    assert.ok(ticketRes.json?.ticket);
    assert.equal(
      ticketRes.json?.fileName,
      "Join_Opname_Subcon_Proyek_Export_Uji_MEP_HARIAN_01-11-2026.pdf",
    );
    assert.equal(
      ticketRes.json?.previewUrl,
      `/api/pdf-preview/${ticketRes.json.ticket}/Join_Opname_Subcon_Proyek_Export_Uji_MEP_HARIAN_01-11-2026.pdf`,
    );

    const previewPath = ticketRes.json.previewUrl.replace(/^\/api/, "");
    const pdfRes = await invokeExportRouter(previewRouter, { url: previewPath });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers["content-type"], "application/pdf");
    assert.match(
      pdfRes.headers["content-disposition"],
      /^inline; filename="Join_Opname_Subcon_Proyek_Export_Uji_MEP_HARIAN_01-11-2026\.pdf"/,
    );
    assert.equal(pdfRes.buffer.subarray(0, 5).toString("utf8"), "%PDF-");
  } finally {
    clearPdfPreviewStore();
    loaded.restore();
  }
});
