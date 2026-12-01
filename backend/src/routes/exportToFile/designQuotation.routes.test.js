'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

function loadDesignQuotationRouterWithPrisma(mockPrisma) {
  const prismaPath = require.resolve('../../lib/prisma');
  const routePath = require.resolve('./designQuotation.routes');
  const oldPrisma = require.cache[prismaPath];
  const oldRoute = require.cache[routePath];

  require.cache[prismaPath] = { id: prismaPath, filename: prismaPath, loaded: true, exports: mockPrisma };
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

function invokeRouter(router, { method = 'GET', url = '/', body = {} }) {
  return new Promise((resolve, reject) => {
    const req = {
      method,
      url,
      originalUrl: `/api${url}`,
      body,
      headers: {},
    };
    const chunks = [];
    const res = new EventEmitter();
    res.statusCode = 200;
    res.headers = {};
    res.writableEnded = false;
    res.headersSent = false;
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.set = (h) => {
      Object.assign(res.headers, h);
      return res;
    };
    res.json = (payload) => {
      res.writableEnded = true;
      resolve({ status: res.statusCode, body: payload, headers: res.headers });
      return res;
    };
    res.write = (chunk) => {
      res.headersSent = true;
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      res.writableEnded = true;
      resolve({ status: res.statusCode, buffer: Buffer.concat(chunks), headers: res.headers });
    };
    router(req, res, (err) => {
      if (err) reject(err);
      else reject(new Error(`Route ${method} ${url} did not handle request`));
    });
  });
}

test('POST design-quotations accepts unit-only survey with unitPrice', async () => {
  let createdData = null;
  const mockPrisma = {
    project: { findUnique: async () => ({ id: 'p1', name: 'Villa Bali', location: 'Bali' }) },
    surveyReport: {
      findFirst: async () => ({
        id: 's1',
        projectId: 'p1',
        areas: [{ dimensions: [{ luasan: null, unit: 5 }] }],
      }),
    },
    designQuotation: {
      create: async ({ data }) => {
        createdData = data;
        return { id: 'q1', ...data, surveyReport: { id: 's1' } };
      },
    },
  };

  const loaded = loadDesignQuotationRouterWithPrisma(mockPrisma);
  try {
    const res = await invokeRouter(loaded.router, {
      method: 'POST',
      url: '/projects/p1/design-quotations',
      body: { surveyReportId: 's1', unitPrice: 200000, discount: 0 },
    });
    assert.equal(res.status, 201);
    assert.equal(createdData.item3dVolume, 0);
    assert.equal(createdData.item2dVolume, 0);
    assert.equal(createdData.unitCount, 5);
    assert.equal(createdData.unitPrice, 200000);
  } finally {
    loaded.restore();
  }
});

test('POST design-quotations accepts combined m2 and unit survey and streams PDF', async () => {
  const storedQuotation = {
    id: 'q2',
    projectId: 'p1',
    surveyReportId: 's2',
    quotationDate: new Date('2026-12-01'),
    discount: 100000,
    item3dVolume: 12,
    item3dPrice: 150000,
    item2dVolume: 12,
    item2dPrice: 100000,
    unitCount: 3,
    unitPrice: 250000,
    project: { id: 'p1', name: 'Rumah Surabaya', location: 'Surabaya' },
    surveyReport: { id: 's2', areas: [] },
  };
  const mockPrisma = {
    project: { findUnique: async () => storedQuotation.project },
    surveyReport: {
      findFirst: async () => ({
        id: 's2',
        projectId: 'p1',
        areas: [{ dimensions: [{ luasan: 12, unit: null }, { luasan: null, unit: 3 }] }],
      }),
    },
    designQuotation: {
      create: async ({ data }) => ({ id: 'q2', ...data, surveyReport: { id: 's2' } }),
      findUnique: async () => storedQuotation,
    },
  };

  const loaded = loadDesignQuotationRouterWithPrisma(mockPrisma);
  try {
    const createRes = await invokeRouter(loaded.router, {
      method: 'POST',
      url: '/projects/p1/design-quotations',
      body: {
        surveyReportId: 's2',
        item3dPrice: 150000,
        item2dPrice: 100000,
        unitPrice: 250000,
        discount: 100000,
      },
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.item3dVolume, 12);
    assert.equal(createRes.body.unitCount, 3);

    const pdfRes = await invokeRouter(loaded.router, {
      method: 'GET',
      url: '/design-quotations/q2/pdf/view',
    });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers['Content-Type'], 'application/pdf');
    assert.equal(
      pdfRes.headers['Content-Disposition'],
      'inline; filename="Penawaran_Desain_Rumah_Surabaya_2026-12-01.pdf"',
    );
    assert.ok(pdfRes.buffer.subarray(0, 5).toString('utf8') === '%PDF-');
  } finally {
    loaded.restore();
  }
});
