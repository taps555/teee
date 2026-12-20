"use strict";

const { toRoman } = require("./romanNumeral");
const {
  toUtcDateKey,
  utcDateFromKey,
  getJakartaTodayKey,
  computeItemScheduleTiming,
  formatScheduleTimingBadge,
} = require("./scheduleStatusHelper");
const {
  loadEffectiveProgressContext,
  resolveEffectiveDailyProgress,
} = require("./effectiveProgressService");

const ITEM_COLORS = ["FFFFE6E6", "FFE6F3FF", "FFE6FFE6", "FFFFF2E6", "FFF2E6FF", "FFE6FFFF", "FFFFF9E6", "FFFFE6F9"];

function fmt2(cell) { cell.numFmt = "#,##0.00"; }
function fmtRp(cell) { cell.numFmt = "#,##0"; }
function fmtPct(cell) { cell.numFmt = "0.00\\%"; }

function colLetter(n) {
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
const weekCol = (w) => colLetter(9 + w);

function colIndexFromLetter(colStr) {
  let num = 0;
  for (let i = 0; i < colStr.length; i++) {
    num = num * 26 + (colStr.charCodeAt(i) - 64);
  }
  return num;
}

function colRange(startCol, endCol) {
  const cols = [];
  let c = colIndexFromLetter(startCol);
  const end = colIndexFromLetter(endCol);
  while (c <= end) {
    cols.push(colLetter(c));
    c++;
  }
  return cols;
}

function autoFitColumn(ws, colLetter, minWidth = 1, maxWidth = 60) {
  const col = ws.getColumn(colLetter);
  let maxLen = minWidth;
  col.eachCell({ includeEmpty: false }, (cell) => {
    const len = String(cell.value ?? "").length;
    if (len > maxLen) maxLen = len;
  });
  col.width = Math.min(maxLen + 2, maxWidth);
}

function fillSolid(cell, argb) {
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function round4(n) {
  const v = Number(n || 0);
  return Math.round(v * 10000) / 10000;
}

/**
 * Nilai item yang dipakai sebagai basis bobot. Mengikuti Join Opname Client
 * (RAP / `rapTotalPrice`), dengan fallback ke RAB bila RAP belum terisi.
 */
function itemValue(it) {
  return Math.max(0, Number(it?.rapTotalPrice ?? it?.rabTotalPrice ?? 0) || 0);
}

function itemUnitValue(it) {
  return Number(it?.rapUnitPrice ?? it?.rabUnitPrice ?? 0) || 0;
}

/**
 * Ringkas timeline DailyProgress (efektif, sudah di-cap 100%) menjadi:
 * - completionDateKey: tanggal pertama akumulasi mencapai 100%
 * - lastProgressDateKey: tanggal terakhir ada progress > 0
 */
function summarizeProgressTimeline(entries = []) {
  const sorted = [...(entries || [])]
    .map((p) => ({
      dateKey: toUtcDateKey(p?.date),
      percent: Number(p?.progressPercent || 0),
    }))
    .filter((p) => p.dateKey)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  let running = 0;
  let completionDateKey = null;
  let lastProgressDateKey = null;

  for (const p of sorted) {
    if (p.percent > 0) {
      lastProgressDateKey = p.dateKey;
      running += p.percent;
      if (!completionDateKey && running >= 100) completionDateKey = p.dateKey;
    }
  }

  return {
    completionDateKey,
    lastProgressDateKey,
    totalPercent: round4(Math.min(100, Math.max(0, running))),
  };
}

/**
 * Rentang jadwal efektif satu item untuk perhitungan bobot rencana mingguan.
 * - Item telat (selesai melewati endDate): rentang diperpanjang sampai minggu
 *   tanggal selesainya, sehingga bobot dibagi ulang ke jumlah minggu yang baru.
 * - Item telat yang belum selesai: rentang diperpanjang sampai minggu berjalan
 *   (hari ini) agar bobot tidak menumpuk di minggu-minggu awal.
 */
function computeItemEffectiveWindow(it, todayKey = getJakartaTodayKey()) {
  const tsStartKey = toUtcDateKey(it?.timeSchedule?.startDate);
  const tsEndKey = toUtcDateKey(it?.timeSchedule?.endDate);
  const timeline = summarizeProgressTimeline(it?.dailyProgress);

  const base = {
    startKey: tsStartKey,
    endKey: tsEndKey,
    tsStartKey,
    tsEndKey,
    isLate: false,
    isActiveLate: false,
    isCompletedLate: false,
    timeline,
  };

  if (!tsStartKey || !tsEndKey) return base;

  let endKey = tsEndKey;
  let isActiveLate = false;
  let isCompletedLate = false;

  if (timeline.completionDateKey) {
    if (timeline.completionDateKey > tsEndKey) {
      endKey = timeline.completionDateKey;
      isCompletedLate = true;
    }
  } else if (todayKey && todayKey > tsEndKey) {
    isActiveLate = true;
    endKey = todayKey;
    if (timeline.lastProgressDateKey && timeline.lastProgressDateKey > endKey) {
      endKey = timeline.lastProgressDateKey;
    }
  }

  return {
    ...base,
    endKey,
    isLate: isActiveLate || isCompletedLate,
    isActiveLate,
    isCompletedLate,
  };
}

function buildWeeklyPeriods(minKey, maxKey) {
  const periods = [];
  if (!minKey || !maxKey || maxKey < minKey) return periods;

  const endUtc = utcDateFromKey(maxKey).getTime();
  let cursor = utcDateFromKey(minKey).getTime();
  let index = 1;

  while (cursor <= endUtc) {
    const startDate = new Date(cursor);
    const endDate = new Date(cursor + 6 * DAY_MS);
    periods.push({
      index,
      label: `M${index}`,
      start: startDate,
      end: endDate,
      startKey: toUtcDateKey(startDate),
      endKey: toUtcDateKey(endDate),
    });
    cursor += 7 * DAY_MS;
    index += 1;
  }
  return periods;
}

const medium = { style: "medium" };
const thin = { style: "thin" };

function filterGroupsByDiscipline(groups, disc, targetSubCategoryId = null) {
  if (disc === 'GENERAL' && !targetSubCategoryId) return groups;
  return groups.map(g => {
    const filterItem = (i) => {
      if (disc !== 'GENERAL') {
        const code = i.workCategory?.code || i.discipline || 'GENERAL';
        if (code !== 'GENERAL' && code !== disc) return false;
      }
      if (targetSubCategoryId) {
        if (i.workSubCategoryId !== targetSubCategoryId && i.workSubCategory?.id !== targetSubCategoryId) {
          return false;
        }
      }
      return true;
    };

    const items = g.items.filter(filterItem);
    const children = (g.children || []).map(c => {
      const cItems = c.items.filter(filterItem);
      if (cItems.length === 0) return null;
      return { ...c, items: cItems };
    }).filter(Boolean);

    if (items.length === 0 && children.length === 0) return null;
    return { ...g, items, children };
  }).filter(Boolean);
}

function drawTable(ws, title, groups, project, periods, startRow, themeColor = "FFD9D9D9", windowsByItemId = new Map()) {
  const allItems = [];
  groups.forEach((g) => {
    allItems.push(...g.items);
    (g.children || []).forEach((sg) => allItems.push(...sg.items));
  });

  const todayKey = getJakartaTodayKey();

  // Deteksi parent/leaf lengkap: relasi BV (parentBvItemId) + relasi RAB (parentId) + header only
  const bvParentIds = new Set(allItems.map((it) => it.bvItem?.parentBvItemId).filter(Boolean));
  const rabParentIds = new Set(allItems.map((it) => it.parentId).filter(Boolean));
  const isParentItem = (it) =>
    bvParentIds.has(it.bvItem?.id) || rabParentIds.has(it.id);
  const isLeafItem = (it) => !isParentItem(it) && !it.isHeaderOnly;

  // Basis bobot mengikuti Join Opname Client: nilai RAP (rapTotalPrice)
  const totalContract = allItems
    .filter(isLeafItem)
    .reduce((sum, it) => sum + itemValue(it), 0);

  function weightOf(it) {
    if (!isLeafItem(it) || totalContract <= 0) return 0;
    return (itemValue(it) / totalContract) * 100;
  }

  // Bobot rencana per minggu: dibagi rata ke minggu-minggu dalam rentang jadwal efektif
  // (item telat memakai rentang yang sudah diperpanjang sampai minggu selesai).
  function periodWeightOf(it) {
    const weight = weightOf(it);
    const out = {};
    if (weight <= 0) return out;

    const win = windowsByItemId.get(it.id) || computeItemEffectiveWindow(it, todayKey);
    if (!win.startKey || !win.endKey) return out;

    const activePeriods = periods.filter(
      (p) => win.startKey <= p.endKey && win.endKey >= p.startKey,
    );
    if (activePeriods.length > 0) {
      const perWeek = weight / activePeriods.length;
      activePeriods.forEach((p) => { out[p.index] = perWeek; });
    }
    return out;
  }

  // Bobot realisasi per minggu dari Join Opname: weight * (progress minggu itu / 100)
  function periodRealizationOf(it) {
    const weight = weightOf(it);
    const out = {};
    if (weight <= 0) return out;

    const entries = (it.dailyProgress || [])
      .map((p) => ({ dateKey: toUtcDateKey(p?.date), percent: Number(p?.progressPercent || 0) }))
      .filter((p) => p.dateKey && p.percent > 0);
    if (entries.length === 0) return out;

    periods.forEach((p) => {
      const pctInPeriod = entries.reduce(
        (sum, e) => (e.dateKey >= p.startKey && e.dateKey <= p.endKey ? sum + e.percent : sum),
        0,
      );
      if (pctInPeriod > 0) out[p.index] = weight * (pctInPeriod / 100);
    });
    return out;
  }

  const leafItems = allItems.filter(isLeafItem);
  const periodWeightsByItem = new Map();
  const periodRealByItem = new Map();
  leafItems.forEach((it) => {
    periodWeightsByItem.set(it.id, periodWeightOf(it));
    periodRealByItem.set(it.id, periodRealizationOf(it));
  });

  const periodTotal = {};
  const periodReal = {};
  periods.forEach((p) => {
    periodTotal[p.index] = round4(
      leafItems.reduce((sum, it) => sum + (periodWeightsByItem.get(it.id)?.[p.index] || 0), 0),
    );
    periodReal[p.index] = round4(
      leafItems.reduce((sum, it) => sum + (periodRealByItem.get(it.id)?.[p.index] || 0), 0),
    );
  });

  let cum = 0;
  const cumulativeTotal = {};
  periods.forEach((p) => {
    cum += periodTotal[p.index];
    cumulativeTotal[p.index] = round4(cum);
  });

  let cumReal = 0;
  const cumulativeReal = {};
  periods.forEach((p) => {
    cumReal += periodReal[p.index];
    cumulativeReal[p.index] = round4(cumReal);
  });

  const lastPeriodCol = weekCol((periods.length || 1) + 1);
  const statusCol = lastPeriodCol;

  // ---- HEADER PROJECT INFO ----
  ws.mergeCells(`B${startRow}:C${startRow + 7}`);
  ws.getCell(`B${startRow}`).value = "";
  ws.getCell(`B${startRow}`).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  ws.getCell(`B${startRow}`).font = { bold: true };
  ws.getCell(`B${startRow}`).border = { top: medium, bottom: medium, left: medium, right: medium };

  try {
    const logoPath = require("path").join(__dirname, "../../public/assets/dives.png");
    const logoId = ws.workbook.addImage({
      filename: logoPath,
      extension: "png",
    });
    ws.addImage(logoId, {
      tl: { col: 1, row: startRow - 1 },
      br: { col: 3, row: startRow + 7 },
      editAs: "oneCell"
    });
  } catch (err) {
    console.error("Gagal menambahkan logo:", err);
  }

  ws.mergeCells(`D${startRow}:I${startRow + 1}`);
  ws.getCell(`D${startRow}`).value = title;
  ws.getCell(`D${startRow}`).font = { bold: true, size: 15 };
  ws.getCell(`D${startRow}`).alignment = { horizontal: "center", vertical: "middle" };
  fillSolid(ws.getCell(`D${startRow}`), themeColor);
  ws.getCell(`D${startRow + 1}`).border = { top: medium, bottom: medium, left: medium, right: medium };

  ws.mergeCells(`J${startRow}:${lastPeriodCol}${startRow + 1}`);
  ws.getCell(`J${startRow}`).value = "";
  ws.getCell(`J${startRow}`).font = { bold: true, size: 15 };
  ws.getCell(`J${startRow}`).alignment = { horizontal: "center", vertical: "middle" };
  fillSolid(ws.getCell(`J${startRow}`), themeColor);
  ws.getCell(`${lastPeriodCol}${startRow + 1}`).border = { top: medium, bottom: medium, left: medium, right: medium };

  const info = [
    ["Nama Kegiatan", project?.name || "-"],
    ["Nama Pekerjaan", project?.client?.name || "-"],
    ["Lokasi Pekerjaan", project?.location || "-"],
    ["Tahun Anggaran", String(project?.hspkPeriod || "-")],
  ];
  let r = startRow + 3;
  for (const [label, value] of info) {
    ws.getCell(`D${r}`).value = label;
    ws.getCell(`E${r}`).value = ":";
    ws.getCell(`E${r}`).alignment = { horizontal: "center" };
    ws.mergeCells(`F${r}:I${r}`);
    ws.getCell(`F${r}`).value = value;
    r++;
  }

  colRange("B", lastPeriodCol).forEach((col) => {
    ws.getCell(`${col}${startRow + 7}`).border = { ...ws.getCell(`${col}${startRow + 7}`).border, bottom: medium };
  });
  for (let row = startRow; row <= startRow + 7; row++) {
    ws.getCell(`B${row}`).border = { ...ws.getCell(`B${row}`).border, left: medium };
    ws.getCell(`${lastPeriodCol}${row}`).border = { ...ws.getCell(`${lastPeriodCol}${row}`).border, right: medium };
  }
  for (let row = startRow + 1; row <= startRow + 7; row++) {
    ws.getCell(`I${row}`).border = { ...ws.getCell(`I${row}`).border, right: medium };
  }

  // ---- HEADER TABEL ----
  r = startRow + 8;
  const hr = r;
  const mainCols = [
    ["B", "NO"], ["C", "ITEM PEKERJAAN"], ["D", "SPESIFIKASI RINGKAS"], ["E", "SAT."],
    ["F", "VOL."], ["G", "HARGA SATUAN"], ["H", "TOTAL HARGA"], ["I", "BOBOT\n(%)"]
  ];
  mainCols.forEach(([col, label]) => {
    ws.mergeCells(`${col}${hr}:${col}${hr + 2}`);
    ws.getCell(`${col}${hr}`).value = label;
  });

  periods.forEach((p) => {
    const col = weekCol(p.index);
    ws.getCell(`${col}${hr}`).value = `M${p.index}`;
    ws.getCell(`${col}${hr + 1}`).value = p.start;
    ws.getCell(`${col}${hr + 1}`).numFmt = "dd/mm/yyyy";
    ws.getCell(`${col}${hr + 2}`).value = p.end;
    ws.getCell(`${col}${hr + 2}`).numFmt = "dd/mm/yyyy";
  });

  ws.mergeCells(`${statusCol}${hr}:${statusCol}${hr + 2}`);
  ws.getCell(`${statusCol}${hr}`).value = "STATUS\nJADWAL";

  for (let row = hr; row <= hr + 2; row++) {
    ws.getRow(row).height = 20;
    ws.getRow(row).eachCell({ includeEmpty: true }, (cell, col) => {
      if (col >= 2) {
        cell.font = cell.font?.bold ? cell.font : { bold: true };
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        fillSolid(cell, themeColor);
        cell.border = { top: row === hr ? medium : thin, bottom: row === hr + 2 ? medium : thin, left: col === 2 ? medium : thin, right: thin };
      }
    });
  }

  r = hr + 3;
  let colorIndex = 0;

  const writeItem = (it, num, hasChildren, isChild = false) => {
    const weight = weightOf(it);
    const pWeight = periodWeightsByItem.get(it.id) || {};

    ws.getCell(`B${r}`).value = num;
    ws.getCell(`B${r}`).alignment = { horizontal: "center" };
    ws.getCell(`C${r}`).value = (isChild ? "- " : "") + (it.name || "");

    if (it.isByOwner) {
      ws.getCell(`E${r}`).value = it.paymentUnit || "";
      ws.getCell(`E${r}`).alignment = { horizontal: "center" };
      ws.getCell(`F${r}`).value = Number(it.volume);
      fmt2(ws.getCell(`F${r}`));
      ["G", "H"].forEach((col) => {
        ws.getCell(`${col}${r}`).value = "By Owner";
        ws.getCell(`${col}${r}`).alignment = { horizontal: "center" };
      });
    } else if (hasChildren) {
      // Empty cells
    } else {
      ws.getCell(`E${r}`).value = it.paymentUnit || "";
      ws.getCell(`E${r}`).alignment = { horizontal: "center" };
      ws.getCell(`F${r}`).value = Number(it.volume);
      fmt2(ws.getCell(`F${r}`));
      ws.getCell(`G${r}`).value = itemUnitValue(it);
      fmtRp(ws.getCell(`G${r}`));
      ws.getCell(`H${r}`).value = itemValue(it);
      fmtRp(ws.getCell(`H${r}`));
      ws.getCell(`I${r}`).value = weight;
      fmtPct(ws.getCell(`I${r}`));

      periods.forEach((p) => {
        if (pWeight[p.index] != null) {
          const cell = ws.getCell(`${weekCol(p.index)}${r}`);
          cell.value = pWeight[p.index];
          fmt2(cell);
          fillSolid(cell, ITEM_COLORS[colorIndex % ITEM_COLORS.length]);
        }
      });

      const timing = computeItemScheduleTiming({
        timeSchedule: it.timeSchedule,
        dailyProgress: it.dailyProgress,
        hasChildren: false,
        referenceDateKey: todayKey,
      });
      const timingText = formatScheduleTimingBadge(timing);
      if (timingText) {
        const stCell = ws.getCell(`${statusCol}${r}`);
        stCell.value = timingText;
        stCell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        stCell.font = { bold: true, size: 9 };
        if (timing.isActiveLate) fillSolid(stCell, "FFFDE2E2");
        else if (timing.isCompletedLate) fillSolid(stCell, "FFFEF3C7");
        else if (timing.isEarly) fillSolid(stCell, "FFDCEEFB");
      }
    }
    
    if (!hasChildren) colorIndex++;
    r++;
  };

  groups.forEach((group, idx) => {
    ws.getCell(`B${r}`).value = toRoman(idx + 1);
    colRange("B", lastPeriodCol).forEach((col) => fillSolid(ws.getCell(`${col}${r}`), themeColor));
    ws.getCell(`C${r}`).value = group.name.toUpperCase();
    ws.getRow(r).font = { bold: true };
    r++;

    const allItemsInGroup = [...group.items, ...(group.children || []).flatMap((sub) => sub.items)];
    const bvParentIdsInGroup = new Set(allItemsInGroup.map((it) => it.bvItem?.parentBvItemId).filter(Boolean));
    const rabParentIdsInGroup = new Set(allItemsInGroup.map((it) => it.parentId).filter(Boolean));
    const itemIdsInGroup = new Set(allItemsInGroup.map((it) => it.bvItem?.id).filter(Boolean));
    const rabItemIdsInGroup = new Set(allItemsInGroup.map((it) => it.id));
    const isChildInGroup = (it) =>
      !!(it.bvItem?.parentBvItemId && itemIdsInGroup.has(it.bvItem.parentBvItemId)) ||
      !!(it.parentId && rabItemIdsInGroup.has(it.parentId));
    const hasChildrenInGroup = (it) =>
      bvParentIdsInGroup.has(it.bvItem?.id) || rabParentIdsInGroup.has(it.id);

    let n = 1;
    let groupTotal = 0;

    for (let i = 0; i < group.items.length; i++) {
      const it = group.items[i];
      const isChild = isChildInGroup(it);
      const hasChildren = hasChildrenInGroup(it);
      writeItem(it, isChild ? "" : n++, hasChildren, isChild);
      if (!hasChildren) groupTotal += itemValue(it);
      const nextItem = group.items[i + 1];
      if (isChild && (!nextItem || !isChildInGroup(nextItem))) r++; 
    }

    for (const sub of group.children || []) {
      ws.getCell(`B${r}`).value = "";
      ws.getCell(`C${r}`).value = sub.name;
      ws.getRow(r).font = { bold: true };
      r++;
      for (let i = 0; i < sub.items.length; i++) {
        const it = sub.items[i];
        const isChild = isChildInGroup(it);
        const hasChildren = hasChildrenInGroup(it);
        writeItem(it, isChild ? "" : n++, hasChildren, isChild);
        if (!hasChildren) groupTotal += itemValue(it);
        const nextItem = sub.items[i + 1];
        if (isChild && (!nextItem || !isChildInGroup(nextItem))) r++; 
      }
    }
    r++;
    ws.getCell(`G${r}`).value = "Sub Total";
    ws.getCell(`G${r}`).font = { italic: true };
    ws.getCell(`H${r}`).value = groupTotal;
    fmtRp(ws.getCell(`H${r}`));
    ws.getRow(r).font = { ...ws.getRow(r).font, bold: true };
    r++;
  });

  const lastItemRow = r;

  ws.getCell(`C${r}`).value = "GRAND TOTAL";
  ws.mergeCells(`C${r}:G${r}`);
  colRange("C", lastPeriodCol).forEach((col) => fillSolid(ws.getCell(`${col}${r}`), "FFFFCCCC"));
  ws.getCell(`H${r}`).value = totalContract;
  fmtRp(ws.getCell(`H${r}`));
  
  // Hardcoded 100 on Grand Total
  ws.getCell(`I${r}`).value = 100;
  fmtPct(ws.getCell(`I${r}`));
  
  ws.getRow(r).font = { bold: true };
  r++;

  const rPlan = r;
  const rCumPlan = r + 1;
  const rReal = r + 2;
  const rCumReal = r + 3;
  const rDev = r + 4;

  const writeSummaryRow = (rowIdx, label, argb, cellValueFn) => {
    ws.getCell(`C${rowIdx}`).value = label;
    ws.getRow(rowIdx).font = { bold: true };
    ["C", "D", "E", "F", "G", "H", "I"].forEach((col) => fillSolid(ws.getCell(`${col}${rowIdx}`), argb));
    ws.mergeCells(`C${rowIdx}:I${rowIdx}`);
    periods.forEach((p) => {
      const col = weekCol(p.index);
      const cell = ws.getCell(`${col}${rowIdx}`);
      const val = cellValueFn(p, col);
      cell.value = val && typeof val === "object" && "formula" in val
        ? { formula: val.formula, result: val.result }
        : val;
      fmt2(cell);
      fillSolid(cell, argb);
    });
  };

  // BOBOT RENCANA — bobot rencana per minggu dari jadwal (item telat sudah dibagi ulang)
  writeSummaryRow(rPlan, "BOBOT RENCANA", "FFFFE599", (p) => round4(periodTotal[p.index] || 0));

  // AKUMULASI BOBOT RENCANA — formula Excel + cached result
  writeSummaryRow(rCumPlan, "AKUMULASI BOBOT RENCANA", "FF9FC5E8", (p, col) => ({
    formula: p.index === 1
      ? `${col}${rPlan}`
      : `${weekCol(p.index - 1)}${rCumPlan}+${col}${rPlan}`,
    result: round4(cumulativeTotal[p.index] || 0),
  }));

  // BOBOT REALISASI — hasil hitung dari Join Opname per minggu
  writeSummaryRow(rReal, "BOBOT REALISASI", "FFB6D7A8", (p) => round4(periodReal[p.index] || 0));

  // AKUMULASI BOBOT REALISASI — formula Excel + cached result (carry-forward di minggu kosong)
  writeSummaryRow(rCumReal, "AKUMULASI BOBOT REALISASI", "FFF9CB9C", (p, col) => ({
    formula: p.index === 1
      ? `${col}${rReal}`
      : `${weekCol(p.index - 1)}${rCumReal}+${col}${rReal}`,
    result: round4(cumulativeReal[p.index] || 0),
  }));

  // DEVIASI — standar Kurva S: Akumulasi Realisasi - Akumulasi Rencana
  writeSummaryRow(rDev, "DEVIASI", "FFFFFFFF", (p, col) => ({
    formula: `${col}${rCumReal}-${col}${rCumPlan}`,
    result: round4((cumulativeReal[p.index] || 0) - (cumulativeTotal[p.index] || 0)),
  }));

  r = rDev + 1;

  for (let row = hr + 3; row < lastItemRow; row++) {
    colRange("B", lastPeriodCol).forEach((col) => {
      ws.getCell(`${col}${row}`).border = { bottom: { style: "dotted" }, left: { style: "thin" }, right: { style: "thin" } };
    });
    ws.getCell(`B${row}`).border = { ...ws.getCell(`B${row}`).border, left: { style: "medium" } };
    ws.getCell(`I${row}`).border = { ...ws.getCell(`I${row}`).border, right: { style: "medium" } };
    ws.getCell(`${lastPeriodCol}${row}`).border = { ...ws.getCell(`${lastPeriodCol}${row}`).border, right: { style: "medium" } };
  }

  for (let row = lastItemRow; row < r; row++) {
    colRange("B", lastPeriodCol).forEach((col) => {
      ws.getCell(`${col}${row}`).border = {
        top: { style: "medium" }, bottom: { style: "medium" },
        left: col === "B" ? { style: "medium" } : { style: "thin" },
        right: col === "I" || col === lastPeriodCol ? { style: "medium" } : { style: "thin" },
      };
    });
  }

  colRange("B", lastPeriodCol).forEach((col) => {
    ws.getCell(`${col}${hr}`).border = { ...ws.getCell(`${col}${hr}`).border, top: { style: "medium" } };
  });

  return r; // return next available row
}

async function buildTimeScheduleSheet(
  ws,
  projectId,
  project,
  prisma,
  viewMode = 'week',
  targetDiscipline = 'ALL',
  targetSubCategoryId = null,
  targetSubCategoryCode = null
) {
  const allGroupsRaw = await prisma.rabGroup.findMany({
    where: { projectId, parentId: null },
    include: {
      items: {
        orderBy: { order: "asc" },
        include: {
          timeSchedule: true,
          dailyProgress: { select: { date: true, progressPercent: true, photoUrls: true }, orderBy: { date: "asc" } },
          bvItem: { select: { id: true, parentBvItemId: true } },
          workCategory: true,
          workSubCategory: true,
        },
      },
      children: {
        include: {
          items: {
            orderBy: { order: "asc" },
            include: {
              timeSchedule: true,
              dailyProgress: { select: { date: true, progressPercent: true, photoUrls: true }, orderBy: { date: "asc" } },
              bvItem: { select: { id: true, parentBvItemId: true } },
              workCategory: true,
              workSubCategory: true,
            },
          },
        },
      },
    },
    orderBy: { order: "asc" },
  });

  const ungroupedItems = await prisma.rabItem.findMany({
    where: { projectId, groupId: null },
    include: {
      timeSchedule: true,
      dailyProgress: { select: { date: true, progressPercent: true, photoUrls: true }, orderBy: { date: "asc" } },
      bvItem: { select: { id: true, parentBvItemId: true } },
      workCategory: true,
      workSubCategory: true,
    },
    orderBy: { order: "asc" },
  });

  if (ungroupedItems.length > 0) {
    allGroupsRaw.push({
      id: "ungrouped",
      name: "Tanpa Group",
      items: ungroupedItems,
      children: [],
    });
  }

  // Calculate global periods across all items
  const allItems = [];
  allGroupsRaw.forEach(g => {
    allItems.push(...g.items);
    (g.children || []).forEach(sg => allItems.push(...sg.items));
  });

  const effectiveCtx = await loadEffectiveProgressContext(prisma, [projectId]);
  for (const it of allItems) {
    const eff = resolveEffectiveDailyProgress(
      effectiveCtx,
      projectId,
      it.id,
      it.dailyProgress,
    );
    it.dailyProgress = eff.entries;
  }

  const todayKey = getJakartaTodayKey();

  // Rentang jadwal efektif per item (item telat sudah diperpanjang sampai minggu selesai)
  const windowsByItemId = new Map();
  allItems.forEach((it) => {
    windowsByItemId.set(it.id, computeItemEffectiveWindow(it, todayKey));
  });

  // Rentang minggu global: jadwal proyek + jadwal efektif item + tanggal realisasi JO
  let minKey = toUtcDateKey(project.startDate);
  let maxKey = minKey || null;

  const expandRange = (key) => {
    if (!key) return;
    if (!minKey || key < minKey) minKey = key;
    if (!maxKey || key > maxKey) maxKey = key;
  };

  allItems.forEach((it) => {
    const win = windowsByItemId.get(it.id);
    expandRange(win.startKey);
    expandRange(win.endKey);
    (it.dailyProgress || []).forEach((p) => expandRange(toUtcDateKey(p.date)));
  });

  if (!minKey) minKey = todayKey;
  if (!maxKey) {
    maxKey = toUtcDateKey(new Date(utcDateFromKey(minKey).getTime() + 30 * DAY_MS));
  }

  const periods = buildWeeklyPeriods(minKey, maxKey);

  // Draw Tables
  let nextRow = 2;

  if (targetSubCategoryId) {
    const subGroups = filterGroupsByDiscipline(allGroupsRaw, targetDiscipline, targetSubCategoryId);
    const title = targetSubCategoryCode
      ? `PROJECT TIME SCHEDULE - ${targetDiscipline} (${targetSubCategoryCode})`
      : `PROJECT TIME SCHEDULE - ${targetDiscipline}`;
    nextRow = drawTable(ws, title, subGroups, project, periods, nextRow, "FFCCE5FF", windowsByItemId);
    nextRow += 5;
  } else if (targetDiscipline === 'ALL' || targetDiscipline === 'GENERAL') {
    const generalGroups = filterGroupsByDiscipline(allGroupsRaw, 'GENERAL');
    if (generalGroups.length > 0 || targetDiscipline === 'GENERAL') {
      nextRow = drawTable(ws, "PROJECT TIME SCHEDULE - GENERAL", generalGroups, project, periods, nextRow, "FFD9D9D9", windowsByItemId);
      nextRow += 5; 
    }
  }

  if (!targetSubCategoryId && targetDiscipline !== 'GENERAL') {
    if (targetDiscipline === 'ALL') {
      const activeCategories = (project.workCategories || [])
        .filter(c => c.isActive && c.workCategory?.isActive)
        .map(c => c.workCategory)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

      for (const cat of activeCategories) {
        const code = cat.code.toUpperCase();
        const groups = filterGroupsByDiscipline(allGroupsRaw, code);
        if (groups.length > 0) {
          nextRow = drawTable(ws, `PROJECT TIME SCHEDULE - ${code}`, groups, project, periods, nextRow, "FFCCE5FF", windowsByItemId);
          nextRow += 5;
        }
      }
    } else {
      const groups = filterGroupsByDiscipline(allGroupsRaw, targetDiscipline);
      if (groups.length > 0 || targetDiscipline !== 'ALL') {
        nextRow = drawTable(ws, `PROJECT TIME SCHEDULE - ${targetDiscipline}`, groups, project, periods, nextRow, "FFCCE5FF", windowsByItemId); 
        nextRow += 5;
      }
    }
  }

  // Set Columns Width
  ws.columns = [
    { width: 5 }, { width: 6 }, { width: 32 }, { width: 20 }, { width: 7 },
    { width: 8 }, { width: 13 }, { width: 13 }, { width: 9 },
    ...Array(periods.length || 1).fill({ width: 13 }),
    { width: 18 },
  ];

  ["C", "D"].forEach((col) => autoFitColumn(ws, col));
  
  ws.eachRow({ includeEmpty: true }, (row) => {
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cell.font = { ...cell.font, name: "Arial Narrow" };
      if (colNumber === 3) { // Column C (Item Pekerjaan)
        cell.alignment = { ...cell.alignment, wrapText: true, vertical: "middle" };
      }
    });
  });
}

module.exports = {
  buildTimeScheduleSheet,
  buildWeeklyPeriods,
  computeItemEffectiveWindow,
  summarizeProgressTimeline,
};
