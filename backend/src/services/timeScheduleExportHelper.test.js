"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const {
  buildTimeScheduleSheet,
  buildWeeklyPeriods,
  computeItemEffectiveWindow,
} = require("./timeScheduleExportHelper");
const {
  toUtcDateKey,
  getJakartaTodayKey,
  utcDateFromKey,
} = require("./scheduleStatusHelper");

function shiftKey(baseKey, days) {
  return toUtcDateKey(new Date(utcDateFromKey(baseKey).getTime() + days * 86400000));
}

function makeItem({
  id,
  name,
  rapTotalPrice,
  rabTotalPrice,
  startKey,
  endKey,
  progress = [],
  rapUnitPrice = 0,
  rabUnitPrice = 0,
  volume = 1,
}) {
  return {
    id,
    name,
    volume,
    paymentUnit: "m2",
    rapUnitPrice,
    rapTotalPrice,
    rabUnitPrice,
    rabTotalPrice,
    isByOwner: false,
    isHeaderOnly: false,
    parentId: null,
    bvItem: { id: `bv-${id}`, parentBvItemId: null },
    timeSchedule: startKey && endKey
      ? { startDate: utcDateFromKey(startKey), endDate: utcDateFromKey(endKey) }
      : null,
    dailyProgress: progress.map((p) => ({
      date: utcDateFromKey(p.dateKey),
      progressPercent: p.percent,
      photoUrls: [],
    })),
  };
}

function findRowByLabel(ws, label) {
  let found = null;
  ws.eachRow((row) => {
    const cell = row.getCell(3);
    if (cell && String(cell.value || "").trim() === label) found = row.number;
  });
  return found;
}

function readSummaryRow(ws, label, periodCount) {
  const row = findRowByLabel(ws, label);
  assert.ok(row, `Baris "${label}" harus ada`);
  const out = [];
  for (let w = 1; w <= periodCount; w++) {
    const colLetter = String.fromCharCode(74 + w - 1); // J, K, L, ...
    const cell = ws.getCell(`${colLetter}${row}`);
    out.push({
      raw: cell.value,
      formula: cell.formula,
      result: cell.result,
    });
  }
  return { row, cells: out };
}

test("computeItemEffectiveWindow: item tepat waktu tidak memperpanjang jadwal", () => {
  const todayKey = "2026-11-30";
  const win = computeItemEffectiveWindow(
    makeItem({
      id: "a",
      name: "A",
      rapTotalPrice: 100,
      rabTotalPrice: 100,
      startKey: "2026-11-20",
      endKey: "2026-12-03",
      progress: [{ dateKey: "2026-11-25", percent: 100 }],
    }),
    todayKey,
  );
  assert.equal(win.endKey, "2026-12-03");
  assert.equal(win.isLate, false);
});

test("computeItemEffectiveWindow: item selesai telat diperpanjang sampai tanggal selesai", () => {
  const todayKey = "2026-12-31";
  const win = computeItemEffectiveWindow(
    makeItem({
      id: "b",
      name: "B",
      rapTotalPrice: 100,
      rabTotalPrice: 100,
      startKey: "2026-11-20",
      endKey: "2026-12-03",
      progress: [
        { dateKey: "2026-11-25", percent: 50 },
        { dateKey: "2026-12-10", percent: 50 },
      ],
    }),
    todayKey,
  );
  assert.equal(win.endKey, "2026-12-10");
  assert.equal(win.isCompletedLate, true);
  assert.equal(win.isLate, true);
});

test("computeItemEffectiveWindow: item telat yang belum selesai diperpanjang sampai hari ini", () => {
  const win = computeItemEffectiveWindow(
    makeItem({
      id: "c",
      name: "C",
      rapTotalPrice: 100,
      rabTotalPrice: 100,
      startKey: "2026-11-20",
      endKey: "2026-12-03",
      progress: [{ dateKey: "2026-11-25", percent: 40 }],
    }),
    "2026-12-15",
  );
  assert.equal(win.endKey, "2026-12-15");
  assert.equal(win.isActiveLate, true);
  assert.equal(win.isLate, true);
});

test("buildWeeklyPeriods: minggu non-overlap 7 hari berbasis kunci tanggal UTC", () => {
  const periods = buildWeeklyPeriods("2026-11-20", "2026-12-11");
  assert.equal(periods.length, 4);
  assert.deepEqual(
    periods.map((p) => [p.startKey, p.endKey]),
    [
      ["2026-11-20", "2026-11-26"],
      ["2026-11-27", "2026-12-03"],
      ["2026-12-04", "2026-12-10"],
      ["2026-12-11", "2026-12-17"],
    ],
  );
});

test("export time schedule: bobot RAP, realisasi JO per minggu, item telat dibagi ulang, deviasi Kurva S", async () => {
  const todayKey = getJakartaTodayKey();
  const day0 = shiftKey(todayKey, -21); // awal minggu 1
  const week = (n) => shiftKey(day0, (n - 1) * 7);

  // Item A: rencana minggu 1-2, selesai tepat waktu di minggu 2 (60% minggu 1, 40% minggu 2)
  const itemA = makeItem({
    id: "item-a",
    name: "Item A",
    rapTotalPrice: 50,
    rabTotalPrice: 100,
    startKey: week(1),
    endKey: shiftKey(week(2), 6),
    progress: [
      { dateKey: shiftKey(week(1), 2), percent: 60 },
      { dateKey: shiftKey(week(2), 3), percent: 40 },
    ],
  });

  // Item B: rencana minggu 1-2, tapi baru selesai di minggu 4 -> bobot dibagi 4 minggu
  const itemB = makeItem({
    id: "item-b",
    name: "Item B",
    rapTotalPrice: 30,
    rabTotalPrice: 100,
    startKey: week(1),
    endKey: shiftKey(week(2), 6),
    progress: [
      { dateKey: shiftKey(week(1), 5), percent: 50 },
      { dateKey: shiftKey(week(4), 2), percent: 50 },
    ],
  });

  // Item C: rencana minggu 3-4, belum ada realisasi
  const itemC = makeItem({
    id: "item-c",
    name: "Item C",
    rapTotalPrice: 20,
    rabTotalPrice: 100,
    startKey: week(3),
    endKey: shiftKey(week(4), 6),
    progress: [],
  });

  const mockPrisma = {
    rabGroup: {
      findMany: async () => [
        { id: "g1", name: "Pekerjaan Umum", items: [itemA, itemB, itemC], children: [] },
      ],
    },
    rabItem: { findMany: async () => [] },
  };

  const project = {
    id: "p1",
    name: "Proyek Uji",
    client: { name: "Klien Uji" },
    location: "Surabaya",
    hspkPeriod: 2026,
    startDate: utcDateFromKey(day0),
    workCategories: [],
  };

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("General");
  await buildTimeScheduleSheet(ws, "p1", project, mockPrisma, "week", "GENERAL");

  // 4 minggu (minggu 1-4): kolom J, K, L, M
  const bobotRencana = readSummaryRow(ws, "BOBOT RENCANA", 4);
  assert.deepEqual(bobotRencana.cells.map((c) => c.raw), [32.5, 32.5, 17.5, 17.5]);

  // BOBOT REALISASI dari Join Opname per minggu
  const bobotRealisasi = readSummaryRow(ws, "BOBOT REALISASI", 4);
  assert.deepEqual(bobotRealisasi.cells.map((c) => c.raw), [45, 20, 0, 15]);

  // AKUMULASI BOBOT RENCANA: formula Excel + cached result
  const cumPlan = readSummaryRow(ws, "AKUMULASI BOBOT RENCANA", 4);
  assert.equal(cumPlan.cells[0].formula, `J${bobotRencana.row}`);
  assert.equal(cumPlan.cells[1].formula, `J${cumPlan.row}+K${bobotRencana.row}`);
  assert.equal(cumPlan.cells[2].formula, `K${cumPlan.row}+L${bobotRencana.row}`);
  assert.equal(cumPlan.cells[3].formula, `L${cumPlan.row}+M${bobotRencana.row}`);
  assert.deepEqual(cumPlan.cells.map((c) => c.result), [32.5, 65, 82.5, 100]);

  // AKUMULASI BOBOT REALISASI: formula + cached result, carry-forward di minggu kosong
  const cumReal = readSummaryRow(ws, "AKUMULASI BOBOT REALISASI", 4);
  assert.equal(cumReal.cells[0].formula, `J${bobotRealisasi.row}`);
  assert.equal(cumReal.cells[1].formula, `J${cumReal.row}+K${bobotRealisasi.row}`);
  assert.equal(cumReal.cells[3].formula, `L${cumReal.row}+M${bobotRealisasi.row}`);
  assert.deepEqual(cumReal.cells.map((c) => c.result), [45, 65, 65, 80]);

  // DEVIASI = Akumulasi Realisasi - Akumulasi Rencana
  const deviasi = readSummaryRow(ws, "DEVIASI", 4);
  assert.equal(deviasi.cells[0].formula, `J${cumReal.row}-J${cumPlan.row}`);
  assert.equal(deviasi.cells[3].formula, `M${cumReal.row}-M${cumPlan.row}`);
  assert.deepEqual(deviasi.cells.map((c) => c.result), [12.5, 0, -17.5, -20]);

  // Item B (telat) dibagi rata ke 4 minggu: 30 / 4 = 7,5 per minggu
  const rowB = findRowByLabel(ws, "Item B");
  assert.ok(rowB);
  assert.deepEqual(
    ["J", "K", "L", "M"].map((c) => ws.getCell(`${c}${rowB}`).value),
    [7.5, 7.5, 7.5, 7.5],
  );

  // Bobot item memakai basis RAP (50/30/20), bukan RAB (yang akan 33,33 semua)
  const rowA = findRowByLabel(ws, "Item A");
  const rowC = findRowByLabel(ws, "Item C");
  assert.equal(ws.getCell(`I${rowA}`).value, 50);
  assert.equal(ws.getCell(`I${rowB}`).value, 30);
  assert.equal(ws.getCell(`I${rowC}`).value, 20);

  // Kolom TOTAL HARGA (H) memakai nilai RAP
  assert.equal(ws.getCell(`H${rowA}`).value, 50);
  assert.equal(ws.getCell(`H${rowB}`).value, 30);
  assert.equal(ws.getCell(`H${rowC}`).value, 20);
});
