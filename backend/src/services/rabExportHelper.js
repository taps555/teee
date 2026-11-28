"use strict";

const fs = require("fs");
const { toRoman } = require("./romanNumeral");
const path = require("path");
const prisma = require("../lib/prisma");
const { buildWorkCategoryItemWhere } = require("./bvCalculationService");
const { terbilangRupiah } = require("../lib/terbilang");


function fmt(cell) {
  cell.numFmt = "#,##0;(#,##0);-";
}

function fmtVol(cell) {
  cell.numFmt = "#,##0.00;(#,##0.00);-";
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

function normalizeRabExportMode(mode) {
  const value = String(mode || "COMBINED")
    .trim()
    .toUpperCase();
  if (["RAP", "COSTING"].includes(value)) return "RAP";
  if (["RAB", "SELLING"].includes(value)) return "RAB";
  if (["COMBINED", "BOTH", "GABUNGAN", "RAP_RAB"].includes(value))
    return "COMBINED";
  return null;
}

function colRange(startCol, endCol) {
  const cols = [];
  let c = startCol.charCodeAt(0);
  const end = endCol.charCodeAt(0);
  while (c <= end) {
    cols.push(String.fromCharCode(c));
    c++;
  }
  return cols;
}

function cloneCell(source, target) {
  target.value = source.value;
  target.style = JSON.parse(JSON.stringify(source.style || {}));
  target.numFmt = source.numFmt;
}

function safeUnmerge(ws, range) {
  try {
    ws.unMergeCells(range);
  } catch (_) {
    // The range may not be merged by an older workbook path.
  }
}

function addDivesLogo(ws) {
  const logoPath = path.resolve(__dirname, "../../public/assets/dives.png");
  if (!fs.existsSync(logoPath)) return;
  const imageId = ws.workbook.addImage({
    filename: logoPath,
    extension: "png",
  });
  ws.addImage(imageId, {
    tl: { col: 1.15, row: 2.15 },
    ext: { width: 145, height: 70 },
  });
}

function finalizeRabSheet(ws, mode, categoryTitle = "") {
  // Clear legacy merges before shifting rows; ExcelJS otherwise retains stale merge ranges.
  Object.keys(ws._merges || {}).forEach((range) => safeUnmerge(ws, range));
  // The reference BQ workbook starts its visual block on row 3.
  ws.insertRow(2, []);
  ["B2:C9", "B3:C10", "D2:J3", "D3:J4"].forEach((range) =>
    safeUnmerge(ws, range),
  );

  const combinedTitleRange = "D3:J4";
  const singleTitleRange = "D3:H4";

  // Legacy helper uses K only to paint an outside border; remove the empty column.
  ws.spliceColumns(11, 1);

  if (mode !== "COMBINED") {
    if (mode === "RAB") {
      for (let row = 11; row <= ws.rowCount; row++) {
        cloneCell(ws.getCell(`I${row}`), ws.getCell(`G${row}`));
        cloneCell(ws.getCell(`J${row}`), ws.getCell(`H${row}`));
      }
    }
    ws.spliceColumns(9, 2);
  }

  // Rebuild only the canonical BQ merges after all row/column shifts.
  ws.mergeCells(mode === "COMBINED" ? combinedTitleRange : singleTitleRange);
  ws.mergeCells("C11:C12");
  ws.mergeCells("G11:H11");
  if (mode === "COMBINED") ws.mergeCells("I11:J11");

  ws.getCell("D3").value = "RENCANA ANGGARAN BIAYA";
  ws.getCell("G11").value = mode === "COMBINED" ? "RAP" : mode;
  if (mode === "COMBINED") ws.getCell("I11").value = "RAB";

  // Match the canonical BQ dimensions. Interior uses the narrower item column.
  const isInterior = String(categoryTitle).trim().toUpperCase() === "INTERIOR";
  const widths = {
    A: 2.5703125,
    B: 5.5703125,
    C: isInterior ? 50.5703125 : 55.5703125,
    D: 13,
    E: 8.5703125,
    F: 13,
    G: 15.5703125,
    H: 13,
    I: 13,
    J: 13,
  };
  Object.entries(widths).forEach(([column, width]) => {
    if (mode === "COMBINED" || column < "I") ws.getColumn(column).width = width;
  });
  ws.properties.defaultRowHeight = 15;

  ws.eachRow({ includeEmpty: true }, (row) => {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { ...cell.font, name: "Arial", size: cell.font?.size || 10 };
    });
    if (
      row.values.some((value) => String(value || "").startsWith("GRAND TOTAL"))
    ) {
      row.height = 30;
    }
  });

  const titleCell = ws.getCell("D3");
  titleCell.font = {
    ...titleCell.font,
    name: "Arial Narrow",
    size: 15,
    bold: true,
  };
  titleCell.alignment = { horizontal: "center", vertical: "middle" };
  titleCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFD9D9D9" },
  };

  addDivesLogo(ws);
  const lastCol = mode === "COMBINED" ? "J" : "H";
  ws.pageSetup = {
    orientation: "landscape",
    paperSize: 9,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    printArea: `B3:${lastCol}${ws.rowCount}`,
    printTitlesRow: "11:12",
    margins: {
      left: 0.4330708661,
      right: 0.1968503937,
      top: 0.7480314961,
      bottom: 0.7480314961,
      header: 0,
      footer: 0,
    },
  };
  ws.views = [{ state: "frozen", ySplit: 12 }];
  ws.headerFooter.oddHeader = "";
  ws.headerFooter.oddFooter = "";
}

function buildRabCategoryItemWhere(categoryFilter = null) {
  const filter =
    typeof categoryFilter === "string"
      ? { categoryCode: categoryFilter }
      : categoryFilter || {};
  const categoryCode = String(filter.categoryCode || "")
    .trim()
    .toUpperCase();

  // Sheet GENERAL di export RAB adalah tampilan gabungan seluruh kategori.
  // Gunakan marker eksplisit agar tidak bertabrakan dengan data legacy General.
  if (filter.includeAllCategories === true) return {};

  if (filter.includeUnassignedWorkCategoryIds) {
    const legacyCategoryIds = [
      ...new Set(
        (filter.includeUnassignedWorkCategoryIds || []).filter(Boolean),
      ),
    ];
    const predicates = [
      { workCategoryId: null, discipline: null },
      ...legacyCategoryIds.map((workCategoryId) => ({ workCategoryId })),
    ];
    return predicates.length === 1 ? predicates[0] : { OR: predicates };
  }

  // GENERAL berarti item yang benar-benar belum masuk kategori/disiplin apa pun,
  // bukan filter kosong yang mengambil seluruh isi proyek.
  if (!filter.workCategoryId && categoryCode === "GENERAL") {
    return { workCategoryId: null, discipline: null };
  }

  return buildWorkCategoryItemWhere(filter);
}

function categoryActivityName(categoryCode, projectName = "") {
  const code = String(categoryCode || "GENERAL")
    .trim()
    .toUpperCase();
  if (["SIPIL", "CIVIL", "CV"].includes(code)) return "Pekerjaan Civil";
  if (["INTERIOR", "INT"].includes(code))
    return "Pekerjaan Interior dan Furniture";
  if (code === "GENERAL") return "Pekerjaan General";
  return `Pekerjaan ${code || projectName || "General"}`;
}

function flattenRabItems(group) {
  const items = [...(group.items || [])];
  for (const child of group.children || []) {
    items.push(...flattenRabItems(child));
  }
  return items;
}

function buildRabParentItemIds(group) {
  const items = flattenRabItems(group);
  const rabItemIds = new Set(items.map((item) => item.id).filter(Boolean));
  const rabItemIdByBvItemId = new Map(
    items
      .filter((item) => item.id && item.bvItem?.id)
      .map((item) => [item.bvItem.id, item.id]),
  );
  const parentIds = new Set();

  for (const item of items) {
    if (item.parentId && rabItemIds.has(item.parentId)) {
      parentIds.add(item.parentId);
    }
    const parentIdFromBv = rabItemIdByBvItemId.get(item.bvItem?.parentBvItemId);
    if (parentIdFromBv) parentIds.add(parentIdFromBv);
  }

  return parentIds;
}

function arrangeRabItems(items = []) {
  const ordered = [...items].sort(
    (a, b) => Number(a.order || 0) - Number(b.order || 0),
  );
  const byId = new Map(ordered.map((item) => [item.id, item]));
  const rabIdByBvId = new Map(
    ordered
      .filter((item) => item.id && item.bvItem?.id)
      .map((item) => [item.bvItem.id, item.id]),
  );
  const childrenByParent = new Map();
  const roots = [];

  for (const item of ordered) {
    const parentId =
      item.parentId || rabIdByBvId.get(item.bvItem?.parentBvItemId);
    if (parentId && byId.has(parentId) && parentId !== item.id) {
      if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
      childrenByParent.get(parentId).push(item);
    } else {
      roots.push(item);
    }
  }

  const rows = [];
  const visited = new Set();
  const visit = (item, depth) => {
    if (visited.has(item.id)) return;
    visited.add(item.id);
    const children = childrenByParent.get(item.id) || [];
    rows.push({ item, depth, children });
    children.forEach((child) => visit(child, depth + 1));
  };
  roots.forEach((item) => visit(item, 0));
  ordered.forEach((item) => visit(item, 0));
  return rows;
}

function deriveRabItemNumber(item, children, fallbackNumber) {
  const ownCode = String(item?.name || "").match(
    /^\s*([A-Z]{1,6}\d+[A-Z0-9]*)\s*-/i,
  )?.[1];
  if (ownCode) return ownCode.toUpperCase();

  for (const child of children || []) {
    const childCode = String(child?.name || "").match(
      /^\s*([A-Z]{1,6}\d+[A-Z0-9]*)-[A-Z0-9]+(?:\s|$)/i,
    )?.[1];
    if (childCode) return childCode.toUpperCase();
  }
  return String(fallbackNumber);
}

function sumRabLeafTotals(group, parentIds = buildRabParentItemIds(group)) {
  let rap = 0;
  let rab = 0;

  for (const item of flattenRabItems(group)) {
    if (item.isHeaderOnly || parentIds.has(item.id)) continue;
    rap += Number(item.rapTotalPrice);
    rab += Number(item.rabTotalPrice);
  }

  return { rap, rab };
}

async function buildRabSheet(
  ws,
  projectId,
  project,
  categoryFilter = null,
  options = {},
) {
  const mode = normalizeRabExportMode(options.mode || "COMBINED") || "COMBINED";
  const itemWhere = buildRabCategoryItemWhere(categoryFilter);

  const rawGroups = await prisma.rabGroup.findMany({
    where: { projectId, parentId: null },
    include: {
      items: {
        where: itemWhere,
        include: {
          bvItem: {
            select: { id: true, parentBvItemId: true, keterangan: true },
          },
        },
        orderBy: { order: "asc" },
      },
      children: {
        include: {
          items: {
            where: itemWhere,
            include: {
              bvItem: {
                select: { id: true, parentBvItemId: true, keterangan: true },
              },
            },
            orderBy: { order: "asc" },
          },
        },
      },
    },
    orderBy: { order: "asc" },
  });

  const groups = rawGroups
    .map((g) => {
      // Filter out sub-groups that have no items
      const children = g.children
        ? g.children.filter((c) => c.items && c.items.length > 0)
        : [];
      return { ...g, children };
    })
    .filter((g) => {
      // Keep group if it has items directly or has children with items
      return (
        (g.items && g.items.length > 0) || (g.children && g.children.length > 0)
      );
    });

  ws.columns = [
    { width: 5 },
    { width: 6 },
    { width: 40 },
    { width: 25 },
    { width: 8 },
    { width: 8 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
  ];

  // ---- HEADER BLOK (logo B2:C8, judul+info mulai D) ----
  ws.mergeCells("B2:C9");

  ws.mergeCells("D2:J3");
  ws.getCell("D2").value = "RENCANA ANGGARAN BIAYA";
  ws.getCell("D2").font = { bold: true, size: 15 };
  ws.getCell("D2").alignment = { horizontal: "center", vertical: "middle" };
  ws.getCell("D2").border = {
    top: { style: "medium" },
    bottom: { style: "medium" },
    left: { style: "medium" },
    right: { style: "medium" },
  };
  ws.getCell("D2").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFD9D9D9" },
  };

  const info = [
    [
      "Nama Kegiatan",
      project.activityName ||
        categoryActivityName(options.categoryTitle, project.name),
    ],
    ["Nama Pekerjaan", project.name || "-"],
    ["Lokasi Pekerjaan", project.location || "-"],
    ["Tahun Anggaran", String(project.hspkPeriod || "-")],
  ];

  let r = 5;
  for (const [label, value] of info) {
    ws.getCell(`D${r}`).value = label;
    ws.getCell(`E${r}`).value = ":";
    ws.getCell(`E${r}`).alignment = { horizontal: "center" };
    ws.mergeCells(`F${r}:J${r}`);
    ws.getCell(`F${r}`).value = value;
    r++;
  }

  colRange("B", "J").forEach((col) => {
    ws.getCell(`${col}2`).border = {
      ...ws.getCell(`${col}2`).border,
      top: { style: "medium" },
    };
    ws.getCell(`${col}9`).border = {
      ...ws.getCell(`${col}9`).border,
      bottom: { style: "medium" },
    };
  });
  for (let row = 2; row <= 9; row++) {
    ws.getCell(`B${row}`).border = {
      ...ws.getCell(`B${row}`).border,
      left: { style: "medium" },
    };
    ws.getCell(`J${row}`).border = {
      ...ws.getCell(`J${row}`).border,
      right: { style: "medium" },
    };
    ws.getCell(`D${row}`).border = {
      ...ws.getCell(`D${row}`).border,
      left: { style: "medium" },
    };
  }

  r = 10;

  // ---- HEADER TABEL ----
  const hr = r;
  ws.mergeCells(`B${hr}:B${hr + 1}`);
  ws.getCell(`B${hr}`).value = "NO";
  ws.mergeCells(`C${hr}:C${hr + 1}`);
  ws.getCell(`C${hr}`).value = "ITEM PEKERJAAN";
  ws.mergeCells(`D${hr}:D${hr + 1}`);
  ws.getCell(`D${hr}`).value = "SPESIFIKASI RINGKAS";
  ws.mergeCells(`E${hr}:E${hr + 1}`);
  ws.getCell(`E${hr}`).value = "SAT.";
  ws.mergeCells(`F${hr}:F${hr + 1}`);
  ws.getCell(`F${hr}`).value = "VOL.";
  ws.mergeCells(`G${hr}:H${hr}`);
  ws.getCell(`G${hr}`).value = "RAP";
  ws.mergeCells(`I${hr}:J${hr}`);
  ws.getCell(`I${hr}`).value = "RAB";
  ws.getCell(`G${hr + 1}`).value = "HARGA SATUAN";
  ws.getCell(`H${hr + 1}`).value = "TOTAL HARGA";
  ws.getCell(`I${hr + 1}`).value = "HARGA SATUAN";
  ws.getCell(`J${hr + 1}`).value = "TOTAL HARGA";

  const lastCol = ws.getCell("J10");

  for (let row = hr; row <= hr + 1; row++) {
    ws.getRow(row).eachCell({ includeEmpty: true }, (cell, col) => {
      if (col >= 2) {
        cell.font = { bold: true };
        cell.alignment = {
          horizontal: "center",
          vertical: "middle",
          wrapText: false,
        };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFD9D9D9" },
        };
        cell.border = {
          top: { style: row === hr ? "medium" : "thin" },
          bottom: { style: row === hr + 1 ? "medium" : "thin" },
          left: { style: col === 2 ? "medium" : "thin" },
          right: { style: col === lastCol ? "medium" : "thin" },
        };
      }
    });
  }

  ["G", "H"].forEach((col) => {
    ws.getCell(`${col}${hr}`).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFD9D9D9" },
    };
    ws.getCell(`${col}${hr + 1}`).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFD9D9D9" },
    };
  });

  ws.getCell(`B${hr}`).border = {
    top: { style: "medium" },
    bottom: { style: "medium" },
    left: { style: "medium" },
    right: { style: "medium" },
  };
  ws.getCell(`C${hr}`).border = {
    top: { style: "medium" },
    bottom: { style: "medium" },
    left: { style: "medium" },
    right: { style: "thin" },
  };
  ws.getCell(`F${hr}`).border = {
    right: { style: "medium" },
    bottom: { style: "medium" },
  };
  ws.getCell(`I${hr}`).border = {
    right: { style: "medium" },
    left: { style: "medium" },
    bottom: { style: "thin" },
  };
  ws.getCell(`I${hr + 1}`).border = {
    left: { style: "medium" },
    bottom: { style: "medium" },
  };
  ws.getCell(`J${hr + 1}`).border = {
    right: { style: "medium" },
    left: { style: "thin" },
    bottom: { style: "medium" },
  };

  // Re-assert the outer header frame after merge propagation so every edge
  // remains identical to the BV table header.
  ["B", "C", "D", "E", "F", "G", "H", "I", "J"].forEach((col) => {
    ws.getCell(`${col}${hr}`).border = {
      ...ws.getCell(`${col}${hr}`).border,
      top: { style: "medium" },
    };
    ws.getCell(`${col}${hr + 1}`).border = {
      ...ws.getCell(`${col}${hr + 1}`).border,
      bottom: { style: "medium" },
    };
  });

  r = hr + 2;
  let grandRap = 0,
    grandRab = 0;

  function writeItem(item, num, hasChildren) {
    const isChild = Boolean(item.parentId || item.bvItem?.parentBvItemId);
    const isParent = Boolean(hasChildren || item.isHeaderOnly);
    const displayName = /^\s*-\s*/.test(item.name || "")
      ? String(item.name).trim()
      : `${isChild ? "- " : ""}${item.name || ""}`;
    ws.getCell(`B${r}`).value = num;
    ws.getCell(`B${r}`).alignment = { horizontal: "center" };
    ws.getCell(`C${r}`).value = displayName;
    ws.getCell(`D${r}`).value = isParent ? "" : item.bvItem?.keterangan || "";

    if (isParent) {
      ["E", "F", "G", "H", "I", "J"].forEach((col) => {
        ws.getCell(`${col}${r}`).value = "";
        ws.getCell(`${col}${r}`).font = { bold: false };
        ws.getCell(`${col}${r}`).alignment = { horizontal: "center" };
      });
    } else if (item.isByOwner) {
      colRange("B", "J").forEach((col) => {
        ws.getCell(`${col}${r}`).fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFFFE985" },
        };
      });
      ["G", "H", "I", "J"].forEach((col) => {
        ws.getCell(`${col}${r}`).value = "By Owner";
        ws.getCell(`${col}${r}`).alignment = { horizontal: "center" };
      });
      ws.getCell(`E${r}`).value = item.paymentUnit;
      ws.getCell(`F${r}`).value = Number(item.volume);
      fmtVol(ws.getCell(`F${r}`));
    } else {
      ws.getCell(`E${r}`).value = item.paymentUnit;
      ws.getCell(`F${r}`).value = Number(item.volume);
      fmtVol(ws.getCell(`F${r}`));
      ws.getCell(`G${r}`).value = Number(item.rapUnitPrice);
      ws.getCell(`H${r}`).value = Number(item.rapTotalPrice);
      ws.getCell(`I${r}`).value = Number(item.rabUnitPrice);
      ws.getCell(`J${r}`).value = Number(item.rabTotalPrice);
      ["G", "H", "I", "J"].forEach((c) => fmt(ws.getCell(`${c}${r}`)));
    }
    r++;
  }

  groups.forEach((group, idx) => {
    ws.getCell(`B${r}`).value = toRoman(idx + 1);
    ws.getCell(`C${r}`).value = group.name.toUpperCase();
    ws.getRow(r).font = { bold: true };
    r++;

    // Gunakan relasi RabItem.parentId dan fallback relasi BV untuk mengenali parent.
    const parentIds = buildRabParentItemIds(group);

    let n = 1;
    for (const row of arrangeRabItems(group.items || [])) {
      const { item, depth, children } = row;
      const isChildRow = Boolean(item.parentId || item.bvItem?.parentBvItemId);
      const isHeader = item.isHeaderOnly || parentIds.has(item.id);
      const number = isChildRow
        ? ""
        : isHeader
          ? deriveRabItemNumber(item, children, n++)
          : depth === 0
            ? String(n++)
            : "";
      writeItem(item, number, isHeader);
    }

    for (const sub of group.children || []) {
      ws.getCell(`B${r}`).value = String(n++);
      ws.getCell(`C${r}`).value = sub.name;
      ws.getRow(r).font = { bold: true };
      r++;

      for (const row of arrangeRabItems(sub.items || [])) {
        const { item, depth, children } = row;
        const isChildRow = Boolean(
          item.parentId || item.bvItem?.parentBvItemId,
        );
        const isHeader = item.isHeaderOnly || parentIds.has(item.id);
        const number = isChildRow
          ? ""
          : isHeader
            ? deriveRabItemNumber(item, children, n++)
            : depth === 0
              ? String(n++)
              : "";
        writeItem(item, number, isHeader);
      }
    }

    r++;

    //SUB TOTAL (leaf-only; header/parent tidak dihitung dua kali)
    const { rap, rab } = sumRabLeafTotals(group, parentIds);
    grandRap += rap;
    grandRab += rab;

    ws.getCell(`G${r}`).value = "Sub Total";
    ws.getCell(`G${r}`).font = { italic: true, bold: true };
    ws.getCell(`H${r}`).value = rap;
    fmt(ws.getCell(`H${r}`));
    ws.getCell(`H${r}`).font = { bold: true };
    ws.getCell(`I${r}`).value = "Sub Total";
    ws.getCell(`I${r}`).font = { italic: true, bold: true };
    ws.getCell(`J${r}`).value = rab;
    fmt(ws.getCell(`J${r}`));
    ws.getCell(`J${r}`).font = { bold: true };
    ["B", "C", "D", "E", "F", "G", "H", "I", "J"].forEach((col) => {
      ws.getCell(`${col}${r}`).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFD9D9D9" },
      };
    });
    r++;
  });
  for (let row = hr + 2; row <= r; row++) {
    ["B", "C", "D", "E", "F", "G", "H", "I", "J"].forEach((col) => {
      ws.getCell(`${col}${row}`).border = {
        // Ikuti gaya BV: garis antarbaris dotted, grid vertikal thin.
        top: row === hr + 2 ? { style: "thin" } : { style: "dotted" },
        bottom: { style: "dotted" },
        left: { style: "thin" },
        right: { style: "thin" },
      };
    });

    // Kunci garis luar dan pemisah blok harga agar konsisten seperti BV.
    ws.getCell(`B${row}`).border = {
      ...ws.getCell(`B${row}`).border,
      left: { style: "medium" },
    };
    ws.getCell(`J${row}`).border = {
      ...ws.getCell(`J${row}`).border,
      right: { style: "medium" },
    };
    ws.getCell(`G${row}`).border = {
      ...ws.getCell(`G${row}`).border,
      left: { style: "medium" },
    };
    ws.getCell(`H${row}`).border = {
      ...ws.getCell(`H${row}`).border,
      right: { style: "medium" },
    };
  }

  ["C", "G", "H", "I", "J"].forEach((col) => autoFitColumn(ws, col));

  ws.getCell(`G${r}`).value = "GRAND TOTAL RAP";
  ws.getCell(`G${r}`).font = { bold: true };
  ws.getCell(`H${r}`).value = grandRap;
  fmt(ws.getCell(`H${r}`));
  ws.getCell(`H${r}`).font = { bold: true };
  ws.getCell(`I${r}`).value = "GRAND TOTAL RAB";
  ws.getCell(`I${r}`).font = { bold: true };
  ws.getCell(`J${r}`).value = grandRab;
  fmt(ws.getCell(`J${r}`));
  ws.getCell(`J${r}`).font = { bold: true };
  ["B", "C", "D", "E", "F", "G", "H", "I", "J"].forEach((col) => {
    ws.getCell(`${col}${r}`).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFD9D9D9" },
    };
    ws.getCell(`${col}${r}`).border = {
      top: { style: "medium" },
      bottom: { style: "medium" },
      left: { style: "thin" },
      right: { style: "thin" },
    };
  });
  ws.getCell(`A${r}`).border = { right: { style: "medium" } };
  ws.getCell(`K${r}`).border = { left: { style: "medium" } };

  const medium = { style: "medium" };
  const thin = { style: "thin" };

  ws.getCell(`G${r}`).border = {
    top: medium,
    bottom: medium,
    left: medium,
    right: thin,
  };
  ws.getCell(`H${r}`).border = {
    top: medium,
    bottom: medium,
    left: thin,
    right: medium,
  };
  ["G", "H"].forEach((col) => {
    ws.getCell(`${col}${r}`).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFCC66" },
    };
  });
  finalizeRabSheet(ws, mode, options.categoryTitle);
  return { mode, grandRap, grandRab, groupCount: groups.length };
}

/**
 * Sheet REKAPITULASI ANGGARAN BIAYA — mengikuti template
 * "RAB_88 SPA - Lorong Room.xlsx": daftar group pekerjaan (I, II, III, ...)
 * dengan jumlah harga per group, JUMLAH TOTAL, DIBULATKAN (ke ribuan), lalu
 * blok tanda tangan "Dibuat Oleh".
 */
const REKAP_MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

function formatTanggalIndonesia(date = new Date()) {
  const d = new Date(date);
  return `${d.getDate()} ${REKAP_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

// Fill header REKAP di template = theme6 (accent3 9BBB59) tint 0.6 => D7E4BD.
// Ditulis sebagai ARGB supaya tidak tergantung theme workbook.
const REKAP_FILL = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFD7E4BD" },
};
const REKAP_RP_FMT =
  '_("Rp"* #,##0_);_("Rp"* \\(#,##0\\);_("Rp"* "-"??_);_(@_)';
const REKAP_FONT = "Arial Narrow";

function addRekapLogo(ws) {
  const logoPath = path.resolve(__dirname, "../../public/assets/dives.png");
  if (!fs.existsSync(logoPath)) return;
  const imageId = ws.workbook.addImage({
    filename: logoPath,
    extension: "png",
  });
  // Template: logo di kiri-atas area header (kolom A), bukan di tengah.
  ws.addImage(imageId, {
    tl: { col: 0.25, row: 1.4 },
    ext: { width: 165, height: 57 },
  });
}

async function buildRekapSheet(ws, projectId, project, options = {}) {
  const mode = normalizeRabExportMode(options.mode || "COMBINED") || "COMBINED";
  // COMBINED & RAB memakai harga jual; RAP memakai harga modal.
  const totalField = mode === "RAP" ? "rapTotalPrice" : "rabTotalPrice";

  const groups = await prisma.rabGroup.findMany({
    where: { projectId, parentId: null },
    include: {
      items: { select: { id: true, rabTotalPrice: true, rapTotalPrice: true } },
      children: {
        include: {
          items: {
            select: { id: true, rabTotalPrice: true, rapTotalPrice: true },
          },
        },
      },
    },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
  });

  const groupTotal = (group) => {
    const rows = [
      ...(group.items || []),
      ...(group.children || []).flatMap((child) => child.items || []),
    ];
    return rows.reduce((sum, item) => sum + Number(item[totalField] || 0), 0);
  };

  const rows = groups
    .map((group) => {
      const itemCount =
        (group.items || []).length +
        (group.children || []).reduce(
          (sum, child) => sum + (child.items || []).length,
          0,
        );
      return { name: group.name || "-", total: groupTotal(group), itemCount };
    })
    // Group kosong (tanpa item sama sekali) tidak perlu masuk rekapan.
    .filter((row) => row.itemCount > 0);

  const thin = { style: "thin" };
  const medium = { style: "medium" };
  const hair = { style: "hair" };
  const LAST = 10; // kolom J

  // ---- Kolom (A..J) ----
  const widths = [
    11.5, 10.71, 10.71, 10.71, 10.71, 10.71, 10.71, 10.71, 10.71, 16.66,
  ];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  const setBorder = (row, col, patch) => {
    const cell = ws.getCell(row, col);
    cell.border = { ...(cell.border || {}), ...patch };
  };
  const font = (cell, size, extra = {}) => {
    cell.font = { name: REKAP_FONT, size, ...extra };
  };

  // ---- Posisi baris ----
  const TITLE = 9;
  const INFO = 11;
  const HEAD = 16;
  const FIRST = 19;
  const totalRow = FIRST + rows.length;
  const roundedRow = totalRow + 2;
  // Baris "Terbilang" tepat di bawah DIBULATKAN, selebar kolom URAIAN (B..I)
  // mengikuti template PDF pelanggan.
  const terbilangRow = roundedRow + 1;
  const frameBottom = terbilangRow;
  const signStart = frameBottom + 4;
  const signEnd = signStart + 10;

  // ---- Frame luar A1:J{frameBottom} ----
  for (let r = 1; r <= frameBottom; r += 1) {
    setBorder(r, 1, { left: medium });
    setBorder(r, LAST, { right: medium });
  }
  for (let c = 1; c <= LAST; c += 1) {
    setBorder(1, c, { top: medium });
    setBorder(frameBottom, c, { bottom: medium });
  }

  // ---- Judul ----
  ws.mergeCells(TITLE, 1, TITLE, LAST);
  const title = ws.getCell(TITLE, 1);
  title.value = "REKAPITULASI ANGGARAN BIAYA";
  font(title, 15, { bold: true });
  title.alignment = { horizontal: "center", vertical: "middle" };
  for (let c = 1; c <= LAST; c += 1) {
    const cell = ws.getCell(TITLE, c);
    cell.fill = REKAP_FILL;
    cell.border = {
      top: medium,
      bottom: medium,
      left: c === 1 ? medium : undefined,
      right: c === LAST ? medium : undefined,
    };
  }
  ws.getRow(TITLE).height = 20;
  ws.getRow(TITLE + 1).height = 19;
  // Garis pemisah tipis di bawah area logo (mengikuti template PDF).
  for (let c = 1; c <= LAST; c += 1) setBorder(TITLE - 1, c, { bottom: thin });

  // ---- Info proyek ----
  const info = [
    [
      "Nama Kegiatan",
      project.activityName || categoryActivityName("", project.name),
    ],
    ["Nama Pekerjaan", project.name || "-"],
    ["Lokasi Pekerjaan", project.location || "-"],
    ["Tahun Anggaran", String(project.hspkPeriod || "-")],
  ];
  info.forEach(([label, value], i) => {
    const r = INFO + i;
    const a = ws.getCell(r, 1);
    const b = ws.getCell(r, 2);
    const c = ws.getCell(r, 3);
    a.value = label;
    b.value = ":";
    c.value = value;
    font(a, 12);
    font(b, 12);
    font(c, 12);
    b.alignment = { horizontal: "center" };
    c.alignment = { horizontal: "left" };
    ws.getRow(r).height = 16;
  });
  ws.getRow(INFO + 4).height = 16;

  // ---- Header tabel (baris 16-17) ----
  ws.mergeCells(HEAD, 1, HEAD + 1, 1);
  ws.mergeCells(HEAD, 2, HEAD + 1, 9);
  ws.mergeCells(HEAD, LAST, HEAD + 1, LAST);
  ws.getCell(HEAD, 1).value = "No";
  ws.getCell(HEAD, 2).value = "URAIAN";
  ws.getCell(HEAD, LAST).value = "JUMLAH HARGA";
  for (let r = HEAD; r <= HEAD + 1; r += 1) {
    for (let c = 1; c <= LAST; c += 1) {
      const cell = ws.getCell(r, c);
      font(cell, 11, { bold: true });
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.fill = REKAP_FILL;
      cell.border = {
        top: r === HEAD ? medium : undefined,
        bottom: r === HEAD + 1 ? medium : undefined,
        left: c === 1 ? medium : c === 2 || c === LAST ? thin : undefined,
        right:
          c === 1 ? medium : c === LAST ? medium : c === 9 ? thin : undefined,
      };
    }
  }
  ws.getRow(HEAD + 1).height = 16;

  // ---- Baris group pekerjaan ----
  let grandTotal = 0;
  rows.forEach((row, i) => {
    const r = FIRST + i;
    const no = ws.getCell(r, 1);
    const name = ws.getCell(r, 2);
    const amount = ws.getCell(r, LAST);
    no.value = toRoman(i + 1);
    name.value = row.name;
    amount.value = Math.round(row.total * 100) / 100;
    amount.numFmt = REKAP_RP_FMT;
    for (let c = 1; c <= LAST; c += 1) font(ws.getCell(r, c), 11);
    no.alignment = { horizontal: "center" };
    ws.getCell(r, 1).border = {
      ...ws.getCell(r, 1).border,
      right: thin,
      top: thin,
      bottom: thin,
    };
    for (let c = 2; c <= 9; c += 1) {
      setBorder(r, c, { top: i === 0 ? hair : hair, bottom: hair });
    }
    setBorder(r, 9, { right: thin });
    setBorder(r, LAST, { left: thin, top: hair, bottom: hair });
    grandTotal += row.total;
  });
  // Template: baris terakhir group punya garis atas thin di kolom B..J.
  if (rows.length > 0) {
    const last = FIRST + rows.length - 1;
    for (let c = 2; c <= LAST; c += 1) setBorder(last, c, { top: thin });
  }

  // ---- JUMLAH TOTAL (formula) ----
  const lastDataRow = Math.max(FIRST, FIRST + rows.length - 1);
  const totalLabel = ws.getCell(totalRow, 9);
  const totalCell = ws.getCell(totalRow, LAST);
  totalLabel.value = "JUMLAH TOTAL";
  totalCell.value = {
    formula: `SUM(J${FIRST}:J${lastDataRow})`,
    result: Math.round(grandTotal * 100) / 100,
  };
  totalCell.numFmt = REKAP_RP_FMT;
  font(totalLabel, 11, { bold: true });
  font(totalCell, 11, { bold: true });
  totalLabel.alignment = { horizontal: "right" };
  for (let c = 2; c <= LAST; c += 1) setBorder(totalRow, c, { top: thin });
  setBorder(totalRow, LAST, { left: thin });
  for (let c = 2; c <= LAST; c += 1) setBorder(totalRow + 1, c, { top: thin });
  setBorder(totalRow + 1, LAST, { left: thin });

  // ---- DIBULATKAN (formula, pembulatan ke bawah ribuan) ----
  const rounded = Math.floor(grandTotal / 1000) * 1000;
  const roundedLabel = ws.getCell(roundedRow, 9);
  const roundedCell = ws.getCell(roundedRow, LAST);
  roundedLabel.value = "DIBULATKAN";
  roundedCell.value = {
    formula: `INT(J${totalRow}/1000)*1000`,
    result: rounded,
  };
  roundedCell.numFmt = REKAP_RP_FMT;
  font(roundedLabel, 11, { bold: true });
  font(roundedCell, 11, { bold: true });
  roundedLabel.alignment = { horizontal: "right" };
  for (let c = 1; c <= LAST; c += 1) {
    setBorder(roundedRow, c, { top: thin, bottom: thin });
  }
  setBorder(roundedRow, 9, { right: thin });
  setBorder(roundedRow, LAST, { left: thin });

  // ---- TERBILANG (selebar kolom URAIAN, di bawah DIBULATKAN) ----
  ws.mergeCells(terbilangRow, 2, terbilangRow, 9);
  const terbilangCell = ws.getCell(terbilangRow, 2);
  terbilangCell.value = `Terbilang : ${terbilangRupiah(rounded)}`;
  font(terbilangCell, 11, { bold: true });
  terbilangCell.alignment = { horizontal: "left", vertical: "middle", wrapText: true };
  setBorder(terbilangRow, 1, { right: thin });
  setBorder(terbilangRow, 9, { right: thin });
  setBorder(terbilangRow, LAST, { left: thin });
  ws.getRow(terbilangRow).height = 24;

  // ---- Blok tanda tangan (kolom I, center, di luar frame) ----
  const company = process.env.RAB_COMPANY_NAME || "CV. BINA RENCANA PERKASA";
  const signer = process.env.RAB_SIGNER_NAME || "JIMMY CHRISTIAN, S.Ds.";
  const signerTitle = process.env.RAB_SIGNER_TITLE || "Direktur Utama";
  const city = process.env.RAB_CITY || "Surabaya";

  const sign = (offset, value, extra = {}) => {
    const cell = ws.getCell(signStart + offset, 9);
    cell.value = value;
    font(cell, 12, extra);
    cell.alignment = { horizontal: "center" };
  };
  sign(0, `${city}, ${formatTanggalIndonesia(new Date())}`);
  sign(1, "Dibuat Oleh :");
  sign(2, company, { bold: true });
  sign(9, signer, { bold: true, underline: true });
  sign(10, signerTitle);
  for (let r = signStart; r <= signEnd; r += 1) ws.getRow(r).height = 16;

  // ---- Logo, tampilan, print ----
  addRekapLogo(ws);
  ws.views = [{ showGridLines: false, zoomScale: 75 }];
  ws.pageSetup = {
    orientation: "portrait",
    paperSize: 9,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 1,
    printArea: `A1:J${signEnd}`,
    margins: {
      left: 0.7,
      right: 0.7,
      top: 0.75,
      bottom: 0.75,
      header: 0.3,
      footer: 0.3,
    },
  };

  return { groupCount: rows.length, grandTotal, rounded };
}

module.exports = {
  buildRabSheet,
  buildRekapSheet,
  normalizeRabExportMode,
  buildRabParentItemIds,
  sumRabLeafTotals,
  arrangeRabItems,
  deriveRabItemNumber,
  buildRabCategoryItemWhere,
  categoryActivityName,
};
