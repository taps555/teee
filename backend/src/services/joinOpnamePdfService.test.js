"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Writable } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const pdfParse = require("pdf-parse");

const {
  MARGIN,
  TABLE_HEADER_H,
  PHOTO_COLS,
  PHOTO_GAP,
  PHOTO_W,
  PHOTO_H,
  buildColumns,
  colX,
  photoGridHeight,
  computePhotoRowsCapacity,
  streamJoinOpnamePdf,
} = require("./joinOpnamePdfService");

function collectPdf(payload, options = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const writable = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        cb();
      },
    });
    writable.on("finish", () => resolve(Buffer.concat(chunks)));
    writable.on("error", reject);
    try {
      const doc = streamJoinOpnamePdf(payload, writable, options);
      doc.on("error", reject);
    } catch (err) {
      reject(err);
    }
  });
}

// Membuat PNG valid minimal 2x2 piksel agar PDFKit benar-benar memanggil doc.image()
function createMinimalPngBuffer(width = 60, height = 80) {
  function crc32(buf) {
    let crc = -1;
    for (let i = 0; i < buf.length; i++) {
      crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
    }
    return (crc ^ -1) >>> 0;
  }
  const CRC_TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    CRC_TABLE[n] = c;
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, "ascii");
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0;
    for (let x = 0; x < width; x++) {
      const off = y * rowSize + 1 + x * 3;
      raw[off] = 200;
      raw[off + 1] = 210;
      raw[off + 2] = 220;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function withTempPng(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jo-pdf-test-"));
  const pngPath = path.join(dir, "sample.png");
  fs.writeFileSync(pngPath, createMinimalPngBuffer());
  try {
    return fn(pngPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function parsePagesText(pdfBuffer) {
  const pages = [];
  await pdfParse(pdfBuffer, {
    pagerender: async (pageData) => {
      const textContent = await pageData.getTextContent();
      const text = textContent.items.map((it) => it.str).join(" ");
      pages.push(text);
      return text;
    },
  });
  return pages;
}

test("columns fit exact A4 portrait content width and photo capacity matches page height", () => {
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const contentWidth = pageWidth - MARGIN * 2;
  const COL = buildColumns(contentWidth);
  const X = colX(COL);

  assert.ok(Math.abs(X.xEnd - X.x0 - contentWidth) < 0.01);
  assert.ok(COL.pekerjan >= 110);
  assert.ok(COL.status >= 45);
  assert.equal(COL.foto, PHOTO_COLS * PHOTO_W + (PHOTO_COLS + 1) * PHOTO_GAP);

  const usableFreshHeight = pageHeight - MARGIN * 2 - TABLE_HEADER_H;
  const maxRowsPerFreshPage = computePhotoRowsCapacity(usableFreshHeight);
  assert.ok(maxRowsPerFreshPage >= 5);
  assert.ok(photoGridHeight(maxRowsPerFreshPage * PHOTO_COLS) <= usableFreshHeight);
  assert.equal(computePhotoRowsCapacity(PHOTO_H + PHOTO_GAP), 0);
});

test("long photo row starts on current page and splits across pages without overflowing", async () => {
  await withTempPng(async (pngPath) => {
    const photos = (n) => Array.from({ length: n }, (_, i) => `photo-${i}.png`);

    const pdfBuffer = await collectPdf(
      {
        project: {
          name: "Greenland Sport Center",
          location: "Menganti Surabaya",
        },
        targetDate: new Date("2026-11-26T00:00:00.000Z"),
        fullTitle: "LAPORAN JOIN OPNAME - KESELURUHAN",
        categories: [
          { name: "MINGGU 1 (19 NOV 2026 - 25 NOV 2026)", items: [] },
          {
            name: "MINGGU 2 (26 NOV 2026 - 02 DES 2026)",
            items: [
              {
                id: "p1",
                rabItemId: "r1",
                name: "FR1 - COUNTER RECEPTIONIST",
                hasChildren: true,
                isChild: false,
                photos: [],
                groupName: "PEKERJAAN AREA RECEPTIONIST",
              },
              {
                id: "c1",
                rabItemId: "r2",
                parentId: "r1",
                name: "Body Counter",
                volNow: 1.021,
                weight: 10.82,
                progNow: 15,
                rekapProgress: 15,
                status: "ON PROGRESS",
                hasChildren: false,
                isChild: true,
                photos: photos(12),
                groupName: "PEKERJAAN AREA RECEPTIONIST",
              },
              {
                id: "c2",
                rabItemId: "r3",
                parentId: "r1",
                name: "Panel Pintu Masuk Counter ( Pintu Koboi )",
                volNow: 0.093,
                weight: 0.53,
                progNow: 10,
                rekapProgress: 10,
                status: "ON PROGRESS",
                hasChildren: false,
                isChild: true,
                photos: photos(1),
                groupName: "PEKERJAAN AREA RECEPTIONIST",
              },
              {
                id: "p2",
                rabItemId: "r4",
                name: "FC1 - COUNTER CABINET FOODCOURT",
                hasChildren: true,
                isChild: false,
                photos: [],
                groupName: "PEKERJAAN AREA FOOD COURT",
              },
              {
                id: "c3",
                rabItemId: "r5",
                parentId: "r4",
                name: "Body Depan Cabinet",
                volNow: 2.64,
                weight: 18.99,
                progNow: 8,
                rekapProgress: 8,
                status: "ON PROGRESS",
                hasChildren: false,
                isChild: true,
                photos: photos(3),
                groupName: "PEKERJAAN AREA FOOD COURT",
              },
              {
                id: "c4",
                rabItemId: "r6",
                parentId: "r4",
                name: "Cabinet Counter",
                volNow: 4.208,
                weight: 29.65,
                progNow: 15,
                rekapProgress: 15,
                status: "ON PROGRESS",
                hasChildren: false,
                isChild: true,
                photos: photos(8),
                groupName: "PEKERJAAN AREA FOOD COURT",
              },
              {
                id: "c5",
                rabItemId: "r7",
                parentId: "r4",
                name: "Top Table Counter - Non Finished",
                volNow: 0,
                weight: 10.36,
                progNow: 0,
                rekapProgress: 0,
                status: "BELUM MULAI",
                hasChildren: false,
                isChild: true,
                photos: [],
                groupName: "PEKERJAAN AREA FOOD COURT",
              },
            ],
          },
        ],
      },
      { resolvePhotoPath: () => pngPath },
    );

    const parsed = await pdfParse(pdfBuffer);
    const pages = await parsePagesText(pdfBuffer);

    // 24 foto + seluruh baris harus muat rapi di 3 halaman (sebelumnya 4 halaman dan terpotong)
    assert.equal(parsed.numpages, 3);
    assert.equal(pages.length, 3);

    // Halaman 1 sudah mulai menampilkan Body Counter (tidak turun seluruhnya ke halaman 2)
    assert.match(pages[0], /FR1 - COUNTER RECEPTIONIST/);
    assert.match(pages[0], /Body Counter/);
    assert.doesNotMatch(pages[0], /\(lanjutan foto\)/);

    // Halaman 2 menampilkan kelanjutan foto Body Counter + item berikutnya
    assert.match(pages[1], /PHOTO DOKUMENTASI/);
    assert.match(pages[1], /Body Counter/);
    assert.match(pages[1], /\(lanjutan foto\)/);
    assert.match(pages[1], /Panel Pintu Masuk Counter/);
    assert.match(pages[1], /Body Depan Cabinet/);

    // Halaman 3 menampilkan Cabinet Counter & Top Table Counter
    assert.match(pages[2], /Cabinet Counter/);
    assert.match(pages[2], /Top Table Counter - Non\s+Finished/);
    assert.doesNotMatch(pages.join(" "), /Foto tidak ditemukan/);
  });
});

test("single item with 24 photos splits cleanly across 3 pages and embeds all image objects", async () => {
  await withTempPng(async (pngPath) => {
    const photos = Array.from({ length: 24 }, (_, i) => `p-${i}.png`);
    let resolvedCount = 0;
    const pdfBuffer = await collectPdf(
      {
        project: { name: "Mega Project", location: "Surabaya" },
        targetDate: new Date("2026-12-01T00:00:00.000Z"),
        fullTitle: "LAPORAN JOIN OPNAME - HARIAN",
        categories: [
          {
            name: "HARI 1 - 01 Des 2026",
            items: [
              {
                id: "item-1",
                rabItemId: "rab-1",
                name: "Pekerjaan Dinding Partisi",
                volNow: 12.5,
                weight: 100,
                progNow: 50,
                rekapProgress: 50,
                status: "ON PROGRESS (LEBIH AWAL)",
                hasChildren: false,
                isChild: false,
                photos,
                groupName: "PEKERJAAN PARTISI",
              },
            ],
          },
        ],
      },
      {
        resolvePhotoPath: () => {
          resolvedCount++;
          return pngPath;
        },
      },
    );

    const pages = await parsePagesText(pdfBuffer);
    assert.equal(pages.length, 3);
    assert.equal(resolvedCount, 24);
    assert.match(pages[0], /Pekerjaan Dinding Partisi/);
    assert.doesNotMatch(pages[0], /\(lanjutan foto\)/);
    assert.match(pages[1], /\(lanjutan foto\)/);
    assert.match(pages[2], /\(lanjutan foto\)/);
    assert.doesNotMatch(pages.join(" "), /Foto tidak ditemukan/);

    const raw = pdfBuffer.toString("latin1");
    assert.match(raw, /\/Subtype \/Image/);
  });
});

test("category and subgroup bars do not get orphaned at page bottom", async () => {
  await withTempPng(async (pngPath) => {
    // Buat 5 item tanpa foto + 1 item 4 foto agar posisi mendekati bawah halaman 1,
    // lalu diikuti kategori baru dengan 1 item berfoto
    const fillerItems = Array.from({ length: 16 }, (_, idx) => ({
      id: `f-${idx}`,
      rabItemId: `rf-${idx}`,
      name: `Item Filler ${idx + 1}`,
      volNow: 1,
      weight: 5,
      progNow: 10,
      rekapProgress: 10,
      status: "ON PROGRESS",
      hasChildren: false,
      isChild: false,
      photos: [],
      groupName: "GROUP AWAL",
    }));

    const pdfBuffer = await collectPdf(
      {
        project: { name: "Anti Orphan Test", location: "Jakarta" },
        targetDate: new Date("2026-12-01T00:00:00.000Z"),
        fullTitle: "LAPORAN JOIN OPNAME - MINGGUAN",
        categories: [
          { name: "HARI 1 - 01 Des 2026", items: fillerItems },
          {
            name: "HARI 2 - 02 Des 2026",
            items: [
              {
                id: "next-1",
                rabItemId: "rn-1",
                name: "Item Hari Kedua",
                volNow: 2,
                weight: 20,
                progNow: 50,
                rekapProgress: 50,
                status: "ON PROGRESS",
                hasChildren: false,
                isChild: false,
                photos: ["a.png", "b.png"],
                groupName: "GROUP HARI KEDUA",
              },
            ],
          },
        ],
      },
      { resolvePhotoPath: () => pngPath },
    );

    const pages = await parsePagesText(pdfBuffer);
    assert.equal(pages.length, 2);
    // HARI 2 dan GROUP HARI KEDUA harus pindah bersama Item Hari Kedua ke halaman 2
    assert.doesNotMatch(pages[0], /HARI 2 - 02 DES 2026/);
    assert.match(pages[1], /HARI 2 - 02 DES 2026/);
    assert.match(pages[1], /GROUP HARI KEDUA/);
    assert.match(pages[1], /Item Hari Kedua/);
  });
});
