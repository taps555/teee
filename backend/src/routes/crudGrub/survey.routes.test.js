'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const zlib = require('node:zlib');

const { streamSurveyPdf } = require('../exportToFile/surveyView.routes');

function loadSurveyRouterWithPrisma(mockPrisma) {
  const prismaPath = require.resolve('../../lib/prisma');
  const routePath = require.resolve('./survey.routes');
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

function invokeJsonSurveyRoute(router, { method = 'POST', url, surveyData }) {
  return new Promise((resolve, reject) => {
    const req = {
      method,
      url,
      originalUrl: `/api${url}`,
      headers: { 'content-type': 'application/json' },
      body: { surveyData: JSON.stringify(surveyData) },
      files: [],
      is: () => false,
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
    };
    router(req, res, (err) => {
      if (err) reject(err);
      else reject(new Error(`Route ${method} ${url} did not handle request`));
    });
  });
}

test('POST surveys persists ls <= 1 and rejects ls > 1', async () => {
  let savedAreas = null;
  const mockPrisma = {
    project: { findUnique: async () => ({ id: 'p1', name: 'Project A' }) },
    surveyReport: {
      create: async ({ data }) => {
        savedAreas = data.areas.create;
        return { id: 's1', ...data };
      },
    },
  };

  const loaded = loadSurveyRouterWithPrisma(mockPrisma);
  try {
    const okRes = await invokeJsonSurveyRoute(loaded.router, {
      method: 'POST',
      url: '/projects/p1/surveys',
      surveyData: {
        surveyDate: '2026-12-01',
        surveyorName: 'Budi',
        areas: [
          {
            areaName: 'R. Tamu',
            dimensions: [
              { keterangan: 'Pekerjaan Persiapan', unit: null, ls: 1 },
              { keterangan: 'AC', unit: 2, ls: 0.5 },
            ],
          },
        ],
      },
    });
    assert.equal(okRes.status, 201);
    assert.equal(savedAreas[0].dimensions.create[0].ls, 1);
    assert.equal(savedAreas[0].dimensions.create[1].unit, 2);
    assert.equal(savedAreas[0].dimensions.create[1].ls, 0.5);

    const badRes = await invokeJsonSurveyRoute(loaded.router, {
      method: 'POST',
      url: '/projects/p1/surveys',
      surveyData: {
        surveyDate: '2026-12-01',
        surveyorName: 'Budi',
        areas: [
          {
            areaName: 'R. Tamu',
            dimensions: [{ keterangan: 'Persiapan', ls: 1.5 }],
          },
        ],
      },
    });
    assert.equal(badRes.status, 400);
    assert.match(badRes.body.error, /LS/i);
  } finally {
    loaded.restore();
  }
});

test('streamSurveyPdf renders LS, UNIT | LS, and LUASAN + LS without vertical divider lines', async () => {
  const chunks = [];
  const stream = new PassThrough();
  stream.on('data', (chunk) => chunks.push(chunk));

  const done = new Promise((resolve) => stream.on('end', resolve));
  streamSurveyPdf(
    {
      surveyDate: new Date('2026-12-01'),
      surveyorName: 'Tester',
      project: { name: 'P1', location: 'Sby' },
      areas: [
        {
          areaName: 'R. Tamu',
          dimensions: [
            { keterangan: 'Persiapan', ls: 1 },
            { keterangan: 'AC', unit: 2, ls: 0.5 },
            { keterangan: 'Dinding', panjang: 4, lebar: 3, tinggi: 3, luasan: 12, unit: 2, ls: 1 },
          ],
          photos: [],
        },
      ],
    },
    stream,
  );
  await done;

  const pdfBuffer = Buffer.concat(chunks);
  assert.equal(pdfBuffer.subarray(0, 5).toString('utf8'), '%PDF-');

  const raw = pdfBuffer.toString('latin1');
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let inflated = '';
  let match;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      inflated += zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('utf8');
    } catch {
      // ignore non-deflate stream
    }
  }
  assert.equal(inflated.includes('370 206 m'), false);
  assert.equal(inflated.includes('390 206 m'), false);
  assert.equal(inflated.includes('410 206 m'), false);
});
