"use strict";

const express = require("express");
const path = require("path");
const ExcelJS = require("exceljs");
const prisma = require("../../lib/prisma");
const { toRoman } = require("../../services/romanNumeral");
const {
  getJakartaTodayKey,
  computeItemScheduleTiming,
  statusForProgress,
  formatStatusWithTiming,
} = require("../../services/scheduleStatusHelper");
const {
  LOCKED_CATEGORY_MESSAGE,
  loadSubconProjectContext,
} = require("../../services/joinOpnameSubconService");

const router = express.Router();

function parseDateUtc(dateInput) {
  if (!dateInput) {
    const now = new Date();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  }
  if (typeof dateInput === "string") {
    const parts = dateInput.slice(0, 10).split("-").map(Number);
    if (parts.length === 3) {
      return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    }
  }
  const d = new Date(dateInput);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function formatDateIso(d) {
  return d.toISOString().slice(0, 10);
}

function formatDateId(d) {
  return d.toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatDateShortId(d) {
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function makeSafeSheetName(rawName, existingSheetNames) {
  let clean = String(rawName || "Sheet")
    .replace(/[\\/?*\[\]:]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) clean = "Sheet";

  const baseName = clean.substring(0, 31);
  let finalName = baseName;
  let counter = 2;

  while (existingSheetNames.has(finalName.toLowerCase())) {
    const suffix = ` (${counter++})`;
    const maxBaseLen = 31 - suffix.length;
    finalName = `${clean.substring(0, maxBaseLen)}${suffix}`;
  }

  existingSheetNames.add(finalName.toLowerCase());
  return finalName;
}

/**
 * Bangun daftar sheet target untuk Excel JO Subcon:
 * tanpa sheet General, hanya kategori & subkategori yang SPK Subcon-nya
 * sudah berstatus DITANDATANGANI / SELESAI.
 */
function buildSubconExcelTargets(context, { workCategoryId = null } = {}) {
  const unlockedCategories = (context.categories || []).filter(
    (c) => c.unlocked && (!c.isNonSubcon || workCategoryId === c.workCategoryId),
  );
  const filteredCats = workCategoryId
    ? unlockedCategories.filter((c) => c.workCategoryId === workCategoryId)
    : unlockedCategories;

  const targets = [];
  for (const cat of filteredCats) {
    const code = String(cat.code || cat.name || "KATEGORI").toUpperCase();
    const catItems = (context.rawItems || []).filter(
      (it) => it.workCategoryId === cat.workCategoryId,
    );
    if (catItems.length === 0) continue;

    targets.push({
      name: code,
      type: "CATEGORY",
      workCategoryId: cat.workCategoryId,
      label: code,
      items: catItems,
    });

    const subCatMap = new Map();
    for (const sub of cat.subCategories || []) {
      if (sub.isActive !== false) {
        subCatMap.set(sub.id, sub);
      }
    }
    for (const it of catItems) {
      if (it.workSubCategoryId && !subCatMap.has(it.workSubCategoryId)) {
        subCatMap.set(it.workSubCategoryId, {
          id: it.workSubCategoryId,
          code: it.workSubCategoryCode || it.workSubCategoryName || "SUB",
          name: it.workSubCategoryName || it.workSubCategoryCode || "SUB",
          sortOrder: 9999,
        });
      }
    }

    const subCats = Array.from(subCatMap.values()).sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
    );
    for (const sub of subCats) {
      const subItems = catItems.filter((it) => it.workSubCategoryId === sub.id);
      if (subItems.length === 0) continue;
      const subCode = String(sub.code || sub.name || "SUB").toUpperCase();
      targets.push({
        name: `${code} - ${subCode}`,
        type: "SUBCATEGORY",
        workCategoryId: cat.workCategoryId,
        workSubCategoryId: sub.id,
        label: `${code} (${subCode})`,
        items: subItems,
      });
    }
  }
  return targets;
}

router.get("/:projectId/join-opname-subcon/export/excel", async (req, res) => {
  try {
    const { projectId } = req.params;
    const { type = "daily", date, month, workCategoryId } = req.query;

    const context = await loadSubconProjectContext(prisma, projectId);
    if (!context) return res.status(404).send("Project not found");

    const exportTargets = buildSubconExcelTargets(context, {
      workCategoryId: workCategoryId || null,
    });

    if (exportTargets.length === 0) {
      return res.status(403).json({
        error: LOCKED_CATEGORY_MESSAGE,
      });
    }

    const project = context.project;
    const wb = new ExcelJS.Workbook();
    const existingSheetNames = new Set();

    const targetDate = parseDateUtc(date);
    const projectStartDate = parseDateUtc(project.startDate || targetDate);
    const diffTime = targetDate.getTime() - projectStartDate.getTime();
    const targetDayNumber =
      Math.max(1, Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1);

    const periods = [];
    let titleType = "HARIAN";

    if (type === "daily") {
      titleType = "HARIAN";
      const dStr = formatDateId(targetDate);
      const targetIso = formatDateIso(targetDate);
      periods.push({
        titleTop: `HARI KE ${targetDayNumber}`,
        titleBottom: dStr,
        startDate: targetDate,
        endDate: targetDate,
        startIso: targetIso,
        endIso: targetIso,
      });
    } else if (type === "weekly") {
      titleType = "MINGGUAN";
      const weekNum = Math.ceil(targetDayNumber / 7);
      const startDay = (weekNum - 1) * 7;
      for (let i = 0; i < 7; i++) {
        const curD = new Date(projectStartDate);
        curD.setUTCDate(curD.getUTCDate() + startDay + i);
        const dStr = formatDateId(curD);
        const iso = formatDateIso(curD);
        periods.push({
          titleTop: `HARI KE ${startDay + i + 1}`,
          titleBottom: dStr,
          startDate: curD,
          endDate: curD,
          startIso: iso,
          endIso: iso,
        });
      }
    } else if (type === "monthly") {
      titleType = "BULANAN";
      let y = targetDate.getUTCFullYear();
      let m = targetDate.getUTCMonth();
      if (month && month.includes("-")) {
        const [my, mm] = month.split("-").map(Number);
        y = my;
        m = mm - 1;
      }
      const numDays = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      for (let i = 1; i <= numDays; i++) {
        const curD = new Date(Date.UTC(y, m, i));
        const dStr = formatDateId(curD);
        const iso = formatDateIso(curD);
        periods.push({
          titleTop: `HARI KE ${i}`,
          titleBottom: dStr,
          startDate: curD,
          endDate: curD,
          startIso: iso,
          endIso: iso,
        });
      }
    } else if (type === "overall") {
      titleType = "KESELURUHAN";
      let maxDate = new Date(projectStartDate);
      (context.rawItems || []).forEach((it) => {
        (it.dailyProgress || []).forEach((p) => {
          const pd = parseDateUtc(p.date);
          if (pd > maxDate) maxDate = pd;
        });
      });

      const totalDays = Math.max(
        1,
        Math.ceil(
          (maxDate.getTime() - projectStartDate.getTime()) /
            (1000 * 60 * 60 * 24),
        ) + 1,
      );
      const totalWeeks = Math.max(1, Math.ceil(totalDays / 7));

      for (let i = 0; i < totalWeeks; i++) {
        const startOfWeek = new Date(projectStartDate);
        startOfWeek.setUTCDate(startOfWeek.getUTCDate() + i * 7);
        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setUTCDate(endOfWeek.getUTCDate() + 6);
        periods.push({
          titleTop: `MINGGU KE ${i + 1}`,
          titleBottom: `${formatDateShortId(startOfWeek)} - ${formatDateShortId(endOfWeek)}`,
          startDate: startOfWeek,
          endDate: endOfWeek,
          startIso: formatDateIso(startOfWeek),
          endIso: formatDateIso(endOfWeek),
        });
      }
    }

    const todayKey = getJakartaTodayKey();

    for (const target of exportTargets) {
      const targetItems = target.items || [];
      const totalContract = targetItems.reduce(
        (sum, it) => sum + Number(it.dealTotalPrice || 0),
        0,
      );

      let overallTotalBobot = 0;
      targetItems.forEach((it) => {
        if (totalContract > 0) {
          const w = Number(it.dealTotalPrice || 0) / totalContract;
          let sumProg = 0;
          (it.dailyProgress || []).forEach((dp) => {
            sumProg += Number(dp.progressPercent || 0);
          });
          if (sumProg > 100) sumProg = 100;
          overallTotalBobot += w * (sumProg / 100);
        }
      });

      const spkMap = new Map();
      targetItems.forEach((it) => {
        if (!spkMap.has(it.spkContractId)) {
          spkMap.set(
            it.spkContractId,
            `${it.contractorName || "-"} (${it.spkNumber || "-"})`,
          );
        }
      });
      const spkInfoStr = Array.from(spkMap.values()).join(", ") || "-";

      const safeSheetName = makeSafeSheetName(target.name, existingSheetNames);
      const ws = wb.addWorksheet(safeSheetName);

      // ---- HEADER PROJECT & SUBCON INFO ----
      const startRow = 1;
      ws.mergeCells(`B${startRow}:C${startRow + 7}`);
      ws.getCell(`B${startRow}`).value = "";
      ws.getCell(`B${startRow}`).alignment = {
        horizontal: "center",
        vertical: "middle",
        wrapText: true,
      };
      ws.getCell(`B${startRow}`).border = {
        top: { style: "medium" },
        bottom: { style: "medium" },
        left: { style: "medium" },
        right: { style: "medium" },
      };
      try {
        const logoPath = path.join(__dirname, "../../../public/assets/dives.png");
        const logoId = ws.workbook.addImage({
          filename: logoPath,
          extension: "png",
        });
        ws.addImage(logoId, {
          tl: { col: 1, row: startRow - 1 },
          ext: { width: 230, height: 130 },
          editAs: "absolute",
        });
      } catch (_err) {
        // Logo opsional jika belum ada di disk test
      }

      const totalCols = 8 + periods.length * 3 + 2;
      const lastPeriodCol = ws.getColumn(Math.max(8, totalCols + 1)).letter;

      ws.mergeCells(`D${startRow}:I${startRow + 1}`);
      const themeColor = "FFFFCCCC";
      ws.getCell(`D${startRow}`).value =
        `LAPORAN ${titleType} - JOIN OPNAME SUBCON ${target.label}`;
      ws.getCell(`D${startRow}`).font = { bold: true, size: 14 };
      ws.getCell(`D${startRow}`).alignment = {
        horizontal: "center",
        vertical: "middle",
      };
      ws.getCell(`D${startRow}`).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: themeColor },
      };
      ws.getCell(`D${startRow + 1}`).border = {
        top: { style: "medium" },
        bottom: { style: "medium" },
        left: { style: "medium" },
        right: { style: "medium" },
      };

      ws.mergeCells(`J${startRow}:${lastPeriodCol}${startRow + 1}`);
      ws.getCell(`J${startRow}`).value = "";
      ws.getCell(`J${startRow}`).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: themeColor },
      };
      ws.getCell(`${lastPeriodCol}${startRow + 1}`).border = {
        top: { style: "medium" },
        bottom: { style: "medium" },
        left: { style: "medium" },
        right: { style: "medium" },
      };

      const info = [
        ["Nama Kegiatan", project?.name || "-"],
        ["Subcon / No. SPK", spkInfoStr],
        ["Lokasi Pekerjaan", project?.location || "-"],
        ["Tahun Anggaran", String(project?.hspkPeriod || "-")],
      ];
      let rInfo = startRow + 3;
      for (const [label, value] of info) {
        ws.getCell(`D${rInfo}`).value = label;
        ws.getCell(`E${rInfo}`).value = ":";
        ws.getCell(`E${rInfo}`).alignment = { horizontal: "center" };
        ws.mergeCells(`F${rInfo}:I${rInfo}`);
        ws.getCell(`F${rInfo}`).value = value;
        ws.getCell(`F${rInfo}`).alignment = { wrapText: true, vertical: "middle" };
        rInfo++;
      }

      const medium = { style: "medium" };
      const colsLetters = [];
      for (let c = 2; c <= Math.max(8, totalCols + 1); c++) {
        colsLetters.push(ws.getColumn(c).letter);
      }
      colsLetters.forEach((col) => {
        ws.getCell(`${col}${startRow + 7}`).border = {
          ...ws.getCell(`${col}${startRow + 7}`).border,
          bottom: medium,
        };
      });
      for (let row = startRow; row <= startRow + 7; row++) {
        ws.getCell(`B${row}`).border = {
          ...ws.getCell(`B${row}`).border,
          left: medium,
        };
        ws.getCell(`${lastPeriodCol}${row}`).border = {
          ...ws.getCell(`${lastPeriodCol}${row}`).border,
          right: medium,
        };
      }
      for (let row = startRow + 1; row <= startRow + 7; row++) {
        ws.getCell(`I${row}`).border = {
          ...ws.getCell(`I${row}`).border,
          right: medium,
        };
      }

      // ---- HEADER TABEL ----
      const hr = startRow + 8;
      const mainCols = [
        ["B", "NO"],
        ["C", "ITEM PEKERJAAN"],
        ["D", "SUBCON / NO. SPK"],
        ["E", "SAT."],
        ["F", "VOL."],
        ["G", "HARGA SATUAN"],
        ["H", "TOTAL HARGA"],
        ["I", "BOBOT\n(%)"],
      ];

      mainCols.forEach(([col, label]) => {
        ws.mergeCells(`${col}${hr}:${col}${hr + 2}`);
        const cell = ws.getCell(`${col}${hr}`);
        cell.value = label;
        cell.font = { bold: true, size: 9 };
        cell.alignment = {
          vertical: "middle",
          horizontal: "center",
          wrapText: true,
        };
        const color = col === "G" || col === "H" ? "FFCCCCCC" : "FFD0CECE";
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: color },
        };
        cell.border = {
          top: { style: "medium" },
          left: { style: "thin" },
          bottom: { style: "medium" },
          right: { style: "thin" },
        };
      });

      const subColors = ["FFFABF8F", "FFB6DDE8", "FFC2D69B"];
      let colIndex = 10; // J
      periods.forEach((period) => {
        ws.mergeCells(hr, colIndex, hr, colIndex + 2);
        const cell1 = ws.getCell(hr, colIndex);
        cell1.value = period.titleTop;
        cell1.font = { bold: true, size: 8 };
        cell1.alignment = { vertical: "middle", horizontal: "center" };
        cell1.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFFFCCCC" },
        };
        cell1.border = {
          top: { style: "medium" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };

        ws.mergeCells(hr + 1, colIndex, hr + 1, colIndex + 2);
        const cell2 = ws.getCell(hr + 1, colIndex);
        cell2.value = period.titleBottom;
        cell2.font = { bold: true, size: 8 };
        cell2.alignment = { vertical: "middle", horizontal: "center" };
        cell2.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFD8D8D8" },
        };
        cell2.border = {
          top: { style: "thin" },
          left: { style: "thin" },
          bottom: { style: "thin" },
          right: { style: "thin" },
        };

        const subLabels = ["PROGRESS (%)", "BOBOT (%)", "VOLUME"];
        subLabels.forEach((label, subIdx) => {
          const cell = ws.getCell(hr + 2, colIndex + subIdx);
          cell.value = label;
          cell.font = { bold: true, size: 8 };
          cell.alignment = { vertical: "middle", horizontal: "center" };
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: subColors[subIdx] },
          };
          cell.border = {
            top: { style: "thin" },
            left: { style: "thin" },
            bottom: { style: "medium" },
            right: { style: "thin" },
          };
        });

        colIndex += 3;
      });

      const finalCols = [
        { c: colIndex, label: "REKAP\nPROGRES" },
        { c: colIndex + 1, label: "STATUS" },
      ];
      finalCols.forEach((fc) => {
        const colLetter = ws.getColumn(fc.c).letter;
        ws.mergeCells(`${colLetter}${hr}:${colLetter}${hr + 2}`);
        const cell = ws.getCell(`${colLetter}${hr}`);
        cell.value = fc.label;
        cell.font = { bold: true, size: 9 };
        cell.alignment = {
          vertical: "middle",
          horizontal: "center",
          wrapText: true,
        };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFD0CECE" },
        };
        cell.border = {
          top: { style: "medium" },
          left: { style: "thin" },
          bottom: { style: "medium" },
          right: { style: "thin" },
        };
      });

      ws.getCell(`B${hr}`).border = {
        ...ws.getCell(`B${hr}`).border,
        left: { style: "medium" },
      };
      ws.getCell(`J${hr}`).border = {
        ...ws.getCell(`J${hr}`).border,
        left: { style: "medium" },
      };
      ws.getCell(`${lastPeriodCol}${hr}`).border = {
        ...ws.getCell(`${lastPeriodCol}${hr}`).border,
        right: { style: "medium" },
      };

      let currentRow = hr + 3;
      let globalItemIndex = 1;
      const dailyBobotSums = new Array(periods.length).fill(0);

      const drawRow = (isGroup, dataArray, isChild = false, customCellFills = null) => {
        const row = ws.getRow(currentRow++);
        dataArray.forEach((val, idx) => {
          const cell = row.getCell(idx + 2);
          cell.value = val;
          cell.border = {
            top: { style: "dotted" },
            left: { style: "thin" },
            bottom: { style: "dotted" },
            right: { style: "thin" },
          };
          cell.font = isGroup
            ? { bold: true, size: 9, name: "Arial Narrow" }
            : { size: 9, name: "Arial Narrow" };

          let align = "center";
          if (idx === 1 || idx === 2) align = "left";
          else if (idx === 4 || idx === 5 || idx === 6) align = "right";

          cell.alignment = {
            horizontal: align,
            vertical: "middle",
            wrapText: true,
          };
          if (idx === 1 && !isGroup && isChild) cell.alignment.indent = 2;

          if (idx >= 8 && idx < 8 + periods.length * 3) {
            const colorIdx = (idx - 8) % 3;
            const customFill = customCellFills?.get(idx);
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: customFill || subColors[colorIdx] },
            };
          } else if (customCellFills?.has(idx)) {
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: customCellFills.get(idx) },
            };
          }
        });
        row.getCell(2).border = {
          ...row.getCell(2).border,
          left: { style: "medium" },
        };
        row.getCell(9).border = {
          ...row.getCell(9).border,
          right: { style: "medium" },
        };
        row.getCell(totalCols + 1).border = {
          ...row.getCell(totalCols + 1).border,
          right: { style: "medium" },
        };
      };

      const buildItemRowData = (it) => {
        const dealTotal = Number(it.dealTotalPrice || 0);
        const weight = totalContract > 0 ? (dealTotal / totalContract) * 100 : 0;
        const unitPrice =
          Number(it.satuanHarga || 0) > 0
            ? Number(it.satuanHarga)
            : dealTotal / (Number(it.volume) || 1);
        const customCellFills = new Map();

        const timing = computeItemScheduleTiming({
          timeSchedule: it.timeSchedule,
          dailyProgress: it.dailyProgress,
          hasChildren: false,
          referenceDateKey: todayKey,
        });

        const rowData = [
          globalItemIndex++,
          (it.isChild ? "- " : "") + it.name,
          `${it.contractorName || "-"} (${it.spkNumber || "-"})`,
          it.paymentUnit || "-",
          Number(it.volume || 0),
          unitPrice,
          dealTotal,
          weight / 100,
        ];

        const sumProgressSoFar = timing.rekapProgress;

        periods.forEach((period, pIndex) => {
          let progNow = 0;
          let hasEarlyInPeriod = false;
          let hasLateInPeriod = false;
          (it.dailyProgress || []).forEach((dp) => {
            const pDateStr = formatDateIso(parseDateUtc(dp.date));
            const pVal = Number(dp.progressPercent || 0);
            const hasPhoto = Array.isArray(dp.photoUrls) && dp.photoUrls.length > 0;
            if (pDateStr >= period.startIso && pDateStr <= period.endIso) {
              progNow += pVal;
              if (timing.hasSchedule && (pVal > 0 || hasPhoto)) {
                if (pDateStr < timing.tsStartKey) hasEarlyInPeriod = true;
                if (pDateStr > timing.tsEndKey) hasLateInPeriod = true;
              }
            }
          });

          if (progNow === 0) {
            rowData.push("", "", "");
          } else {
            const progVal = progNow / 100;
            const bobotVal = progVal * (weight / 100);
            const volVal = progVal * Number(it.volume || 0);
            const baseIdx = rowData.length;
            rowData.push(progVal, bobotVal, volVal);
            dailyBobotSums[pIndex] += bobotVal;
            if (hasLateInPeriod) {
              customCellFills.set(baseIdx, "FFFDE2E2");
              customCellFills.set(baseIdx + 1, "FFFDE2E2");
              customCellFills.set(baseIdx + 2, "FFFDE2E2");
            } else if (hasEarlyInPeriod) {
              customCellFills.set(baseIdx, "FFDCEEFB");
              customCellFills.set(baseIdx + 1, "FFDCEEFB");
              customCellFills.set(baseIdx + 2, "FFDCEEFB");
            }
          }
        });

        rowData.push(sumProgressSoFar / 100);
        const statusIdx = rowData.length;
        const statusText = formatStatusWithTiming(
          statusForProgress(sumProgressSoFar),
          timing,
        );
        rowData.push(statusText);
        if (timing.isActiveLate) {
          customCellFills.set(statusIdx, "FFFDE2E2");
        } else if (timing.isCompletedLate) {
          customCellFills.set(statusIdx, "FFFEF3C7");
        } else if (timing.isEarly) {
          customCellFills.set(statusIdx, "FFDCEEFB");
        } else if (sumProgressSoFar >= 100) {
          customCellFills.set(statusIdx, "FFD1FAE5");
        }

        return { rowData, customCellFills };
      };

      // Kelompokkan item berdasarkan groupName (terurut sesuai Group RAB)
      const grouped = new Map();
      targetItems.forEach((it) => {
        const gName = it.groupName || "Tanpa Group";
        if (!grouped.has(gName)) grouped.set(gName, []);
        grouped.get(gName).push(it);
      });

      let groupCounter = 1;
      for (const [groupName, groupItems] of grouped.entries()) {
        const groupHeader = [
          groupName === "Tanpa Group" ? "" : toRoman(groupCounter++),
          groupName,
          "",
          "",
          "",
          "",
          "",
          "",
        ];
        periods.forEach(() => groupHeader.push("", "", ""));
        groupHeader.push("", "");
        drawRow(true, groupHeader);

        groupItems.forEach((it) => {
          const built = buildItemRowData(it);
          drawRow(false, built.rowData, it.isChild, built.customCellFills);
        });
      }

      const lastDataRow = ws.getRow(currentRow - 1);
      for (let c = 2; c <= totalCols + 1; c++) {
        lastDataRow.getCell(c).border = {
          ...lastDataRow.getCell(c).border,
          bottom: { style: "medium" },
        };
      }

      // GRAND TOTAL
      const grandTotalRow = ws.getRow(currentRow++);
      for (let c = 2; c <= totalCols + 1; c++) {
        grandTotalRow.getCell(c).border = {
          top: { style: "medium" },
          bottom: { style: "medium" },
          left: { style: "thin" },
          right: { style: "thin" },
        };
        grandTotalRow.getCell(c).font = {
          bold: true,
          size: 9,
          name: "Arial Narrow",
        };
        grandTotalRow.getCell(c).alignment = {
          horizontal: "center",
          vertical: "middle",
        };
        if (c >= 10 && c < 10 + periods.length * 3) {
          const colorIdx = (c - 10) % 3;
          grandTotalRow.getCell(c).fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: subColors[colorIdx] },
          };
        }
      }
      ws.mergeCells(`C${currentRow - 1}:G${currentRow - 1}`);
      grandTotalRow.getCell(3).value = "GRAND TOTAL";
      grandTotalRow.getCell(3).alignment = {
        horizontal: "right",
        vertical: "middle",
      };
      grandTotalRow.getCell(8).value = totalContract;
      grandTotalRow.getCell(8).alignment = {
        horizontal: "right",
        vertical: "middle",
      };
      grandTotalRow.getCell(2).border = {
        ...grandTotalRow.getCell(2).border,
        left: { style: "medium" },
      };
      grandTotalRow.getCell(9).border = {
        ...grandTotalRow.getCell(9).border,
        right: { style: "medium" },
      };
      grandTotalRow.getCell(totalCols + 1).border = {
        ...grandTotalRow.getCell(totalCols + 1).border,
        right: { style: "medium" },
      };

      // TOTAL PROGRESS
      const totalProgressRow = ws.getRow(currentRow++);
      for (let c = 2; c <= totalCols + 1; c++) {
        totalProgressRow.getCell(c).border = {
          top: { style: "medium" },
          bottom: { style: "medium" },
          left: { style: "thin" },
          right: { style: "thin" },
        };
        totalProgressRow.getCell(c).font = {
          bold: true,
          size: 9,
          name: "Arial Narrow",
        };
        totalProgressRow.getCell(c).alignment = {
          horizontal: "center",
          vertical: "middle",
        };
        if (c >= 10 && c < 10 + periods.length * 3) {
          const colorIdx = (c - 10) % 3;
          totalProgressRow.getCell(c).fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: subColors[colorIdx] },
          };
        }
      }
      ws.mergeCells(`C${currentRow - 1}:H${currentRow - 1}`);
      totalProgressRow.getCell(3).value = "TOTAL PROGRESS";
      totalProgressRow.getCell(3).alignment = {
        horizontal: "right",
        vertical: "middle",
      };

      dailyBobotSums.forEach((sum, idx) => {
        if (sum > 0) {
          totalProgressRow.getCell(10 + idx * 3 + 1).value = sum;
        }
      });
      totalProgressRow.getCell(9).value = 1; // 100%
      totalProgressRow.getCell(totalCols).value = overallTotalBobot;

      totalProgressRow.getCell(2).border = {
        ...totalProgressRow.getCell(2).border,
        left: { style: "medium" },
      };
      totalProgressRow.getCell(9).border = {
        ...totalProgressRow.getCell(9).border,
        right: { style: "medium" },
      };
      totalProgressRow.getCell(totalCols + 1).border = {
        ...totalProgressRow.getCell(totalCols + 1).border,
        right: { style: "medium" },
      };

      ws.getColumn(2).width = 5;
      ws.getColumn(3).width = 35;
      ws.getColumn(4).width = 30;
      ws.getColumn(5).width = 7.5;
      ws.getColumn(6).width = 8;
      ws.getColumn(7).width = 14;
      ws.getColumn(8).width = 14;
      ws.getColumn(9).width = 10;

      ws.getColumn(9).numFmt = "0.00%";
      ws.getColumn(6).numFmt = "#,##0.00";
      ws.getColumn(7).numFmt = "#,##0.00";
      ws.getColumn(8).numFmt = "#,##0";

      for (let r = hr + 3; r < currentRow; r++) {
        let cIdx = 10;
        periods.forEach(() => {
          ws.getCell(r, cIdx).numFmt = "0.00%";
          ws.getCell(r, cIdx + 1).numFmt = "0.00%";
          ws.getCell(r, cIdx + 2).numFmt = "#,##0.00";
          cIdx += 3;
        });
        ws.getCell(r, totalCols).numFmt = "0.00%";
      }

      let colI = 10;
      periods.forEach(() => {
        ws.getColumn(colI++).width = 9.5;
        ws.getColumn(colI++).width = 9.5;
        ws.getColumn(colI++).width = 9.5;
      });
      ws.getColumn(totalCols).width = 12;
      ws.getColumn(totalCols + 1).width = 15;

      ws.eachRow({ includeEmpty: true }, (row) => {
        row.eachCell({ includeEmpty: true }, (cell) => {
          cell.font = { ...cell.font, name: "Arial Narrow" };
        });
      });
    }

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    const safeProjectName = (project.name || "Project")
      .replace(/[^a-z0-9]+/gi, "_")
      .replace(/^_+|_+$/g, "");
    const [yStr, mStr, dStr] = formatDateIso(targetDate).split("-");
    const dateFormatted = `${dStr}-${mStr}-${yStr}`;
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Join_Opname_Subcon_${safeProjectName}_${titleType}_${dateFormatted}.xlsx"`,
    );

    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error("Join Opname Subcon Excel error:", error);
    if (!res.headersSent) res.status(500).json({ error: error.message });
  }
});

module.exports = router;
module.exports.buildSubconExcelTargets = buildSubconExcelTargets;
