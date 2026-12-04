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
  const headerRectMatch = inflated.match(/30 (\d+(?:\.\d+)?) 535\.28 16 re/);
  assert.ok(headerRectMatch, 'Expected table header rectangle');
  const rowTopY = Number(headerRectMatch[1]) + 29;
  assert.equal(inflated.includes(`350 ${rowTopY} m`), true);
  assert.equal(inflated.includes(`370 ${rowTopY} m`), false);
  assert.equal(inflated.includes(`390 ${rowTopY} m`), false);
  assert.equal(inflated.includes(`410 ${rowTopY} m`), false);
});

test('streamSurveyPdf advances meta info rows cleanly without overlap on multiline notes', async () => {
  const chunks = [];
  const stream = new PassThrough();
  stream.on('data', (chunk) => chunks.push(chunk));

  const done = new Promise((resolve) => stream.on('end', resolve));
  streamSurveyPdf(
    {
      surveyDate: new Date('2026-12-02'),
      surveyorName: 'Salsabilla Firyal',
      notes: [
        '1. Pek. Instalasi CCTV dan VDR+HDD (Jasa)',
        '2. Pek. Pintu Kamar Tidur dan Kamar Mandi',
        '3. Pek. Pintu Solid Utama',
        '4. Pek. Cover PLN',
        '5. Pek. Instalasi Lampu Taman depan dan belakang (icl. Material)',
        '6. Pek. Pembuatan Sign House (icl. Material)',
        '7. Pek. Perapian kabel',
        '8. Pek. Pembuatan Taman depan dan belakang',
      ].join('\n'),
      project: { name: 'Crystal Golf MP15 - 3A', location: 'Crystal Golf MP15- 3A' },
      areas: [],
    },
    stream,
  );
  await done;

  const pdfBuffer = Buffer.concat(chunks);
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

  // Extract baseline Y positions (bottom-up PDF coordinates) for label column (x = 30)
  const labelYs = [];
  const labelTmRegex = /1 0 0 1 30 (\d+(?:\.\d+)?) Tm/g;
  while ((match = labelTmRegex.exec(inflated)) !== null) {
    labelYs.push(Number(match[1]));
  }
  assert.equal(labelYs.length, 5);
  for (let i = 1; i < labelYs.length; i++) {
    assert.ok(labelYs[i - 1] - labelYs[i] >= 12, `Expected meta row ${i} not to overlap previous row`);
  }
  // JENIS PROYEK (index 1) has 8 lines (~81pt height), so LOKASI PROYEK (index 2) must drop > 75pt
  assert.ok(labelYs[1] - labelYs[2] > 75, `Expected JENIS PROYEK gap > 75pt, got ${labelYs[1] - labelYs[2]}`);

  // Banner judul langsung di atas (y = 30, tanpa ruang logo kosong)
  assert.ok(inflated.includes('30 30 535.28 22 re'), 'Expected title banner right at PAGE_MARGIN (y=30)');

  // Table header pink box (30 <y> 535.28 16 re) must start below SURVEYOR baseline
  const headerRectMatch = inflated.match(/30 (\d+(?:\.\d+)?) 535\.28 16 re/);
  assert.ok(headerRectMatch, 'Expected table header rectangle');
  const tableHeaderTopBottomUp = 841.89 - Number(headerRectMatch[1]);
  assert.ok(
    labelYs[4] - tableHeaderTopBottomUp >= 5,
    `Expected SURVEYOR baseline (${labelYs[4]}) above table header (${tableHeaderTopBottomUp})`,
  );
});
