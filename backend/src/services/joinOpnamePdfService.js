"use strict";
const PDFDocument = require("pdfkit");
const path = require("path");
const fs = require("fs");
const { toRoman } = require("./romanNumeral");

// ==========================================
// KONSTANTA STYLE & LAYOUT A4 PORTRAIT
// ==========================================
const BORDER = "#000000";
const PHOTO_BORDER = "#cbd5e1";
const GREY_TEXT = "#000000";
const MUTED_TEXT = "#64748b";
const GREY_HEADER_BG = "#e0e0e0";
const PINK_LIGHT = "#fce4ec";
const SUBGROUP_BG = "#fef3c7";
const PARENT_BG = "#dbeafe";

const MARGIN = 20;
const MIN_ROW_H = 30;
const TABLE_HEADER_H = 32;

const PHOTO_COLS = 2;
const PHOTO_GAP = 4;
const PHOTO_W = 98;
const PHOTO_H = 130;

function buildColumns(contentWidth) {
  const no = 24;
  const vol = 38;
  const bobot = 38;
  const progNow = 42;
  const progRekap = 42;
  const status = 48;
  const foto = PHOTO_COLS * PHOTO_W + (PHOTO_COLS + 1) * PHOTO_GAP;
  const pekerjan =
    contentWidth - (no + vol + bobot + progNow + progRekap + status + foto);
  return { no, pekerjan, foto, vol, bobot, progNow, progRekap, status };
}

function colX(COL) {
  const x0 = MARGIN;
  const x1 = x0 + COL.no;
  const x2 = x1 + COL.pekerjan;
  const x3 = x2 + COL.foto;
  const x4 = x3 + COL.vol;
  const x5 = x4 + COL.bobot;
  const x6 = x5 + COL.progNow;
  const x7 = x6 + COL.progRekap;
  const xEnd = x7 + COL.status;
  return { x0, x1, x2, x3, x4, x5, x6, x7, xEnd };
}

function formatPercent(num) {
  return Number(num || 0).toFixed(2);
}

function formatNumber(num) {
  return Number(num || 0).toLocaleString("id-ID");
}

function fmtDate(d) {
  if (!d) return "-";
  return new Date(d).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function defaultResolvePhotoPath(photo) {
  if (!photo) return null;
  const filePath = path.join(process.cwd(), "public", photo);
  return fs.existsSync(filePath) ? filePath : null;
}

/**
 * Menjalankan operasi gambar PDFKit tanpa memicu auto-page-break internal
 * ketika teks berada dekat margin bawah halaman.
 */
function withDisabledAutoPageBreak(doc, fn) {
  const prevBottomMargin = doc.page.margins.bottom;
  doc.page.margins.bottom = -9999;
  try {
    return fn();
  } finally {
    doc.page.margins.bottom = prevBottomMargin;
  }
}

function drawHeader(doc, project, contentWidth, targetDate, titleText, extraHeaderRows = []) {
  const x0 = MARGIN;
  let y = MARGIN;
  const sepX = x0 + 180;
  const infoX = x0 + 190;
  const labelW = 100;
  const valueX = infoX + labelW;
  const valueW = contentWidth - (valueX - x0) - 10;

  const infoRows = [
    ["NAMA PROJECT", project?.name || "-"],
    ["LOKASI PROYEK", project?.location || "-"],
    ["TANGGAL OPNAME", fmtDate(targetDate)],
    ...(Array.isArray(extraHeaderRows) ? extraHeaderRows : []),
  ];

  doc.font("Helvetica").fontSize(9);
  const rowHeights = infoRows.map(([, val]) => {
    const h = doc.heightOfString(String(val), { width: valueW });
    return Math.max(18, h + 6);
  });
  const totalInfoH = 12 + rowHeights.reduce((a, b) => a + b, 0) + 6;
  const headerH = Math.max(70, totalInfoH);

  withDisabledAutoPageBreak(doc, () => {
    doc.strokeColor(BORDER).lineWidth(0.5);
    doc.rect(x0, y, contentWidth, headerH).stroke(BORDER);

    try {
      const logoPath = path.join(process.cwd(), "public/assets/dives.png");
      if (fs.existsSync(logoPath)) {
        doc.image(logoPath, x0 + 10, y + (headerH - 50) / 2, { fit: [140, 50] });
      } else {
        throw new Error("Logo not found");
      }
    } catch (_err) {
      doc
        .font("Helvetica-Bold")
        .fontSize(20)
        .fillColor("#111111")
        .text("IVES", x0 + 14, y + (headerH - 36) / 2);
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(GREY_TEXT)
        .text("INTERIOR CONTRACTOR", x0 + 14, y + (headerH - 36) / 2 + 24);
    }

    doc.moveTo(sepX, y).lineTo(sepX, y + headerH).stroke(BORDER);

    let rowY = y + 12;
    infoRows.forEach(([label, val], idx) => {
      doc.font("Helvetica-Bold").fontSize(8).fillColor(GREY_TEXT);
      doc.text(label, infoX, rowY);
      doc.text(":", infoX + labelW - 8, rowY);

      doc.font("Helvetica").fontSize(9).fillColor("#111111");
      doc.text(String(val), valueX, rowY, { width: valueW });
      rowY += rowHeights[idx];
    });

    y += headerH;

    doc.font("Helvetica-Bold").fontSize(11.5);
    const titleH = doc.heightOfString(titleText, { width: contentWidth - 16 });
    const titleBarH = Math.max(22, titleH + 10);

    doc.rect(x0, y, contentWidth, titleBarH).fillAndStroke(GREY_HEADER_BG, BORDER);
    doc
      .fillColor("#111111")
      .font("Helvetica-Bold")
      .fontSize(11.5)
      .text(titleText, x0 + 8, y + (titleBarH - titleH) / 2, {
        width: contentWidth - 16,
        align: "center",
      });

    y += titleBarH;
  });

  return y;
}

function drawTableHeader(doc, y, COL, X) {
  const rowH = TABLE_HEADER_H;
  withDisabledAutoPageBreak(doc, () => {
    doc.strokeColor(BORDER).lineWidth(0.5);
    doc.rect(X.x0, y, X.xEnd - X.x0, rowH).fillAndStroke(GREY_HEADER_BG, BORDER);
    doc.fillColor("#000000").font("Helvetica-Bold").fontSize(8);

    const y1 = y + 12;
    const y2 = y + 6;

    doc.text("NO", X.x0, y1, { width: COL.no, align: "center" });
    doc.text("PEKERJAAN", X.x1 + 4, y1, { width: COL.pekerjan - 8 });
    doc.text("PHOTO DOKUMENTASI", X.x2, y1, { width: COL.foto, align: "center" });
    doc.text("VOL\nAKTUAL", X.x3, y2, { width: COL.vol, align: "center" });
    doc.text("BOBOT\n(%)", X.x4, y2, { width: COL.bobot, align: "center" });
    doc.text("PROG\nSAAT INI", X.x5, y2, { width: COL.progNow, align: "center" });
    doc.text("PROG\nREKAP", X.x6, y2, { width: COL.progRekap, align: "center" });
    doc.text("STATUS", X.x7, y1, { width: COL.status, align: "center" });

    const xs = [X.x1, X.x2, X.x3, X.x4, X.x5, X.x6, X.x7];
    xs.forEach((x) => doc.moveTo(x, y).lineTo(x, y + rowH).stroke(BORDER));
  });
  return y + rowH;
}

function computeCategoryBarHeight(doc, name, X) {
  doc.font("Helvetica-Bold").fontSize(10);
  const textH = doc.heightOfString((name || "-").toUpperCase(), {
    width: X.xEnd - X.x0 - 12,
    align: "center",
  });
  return Math.max(20, textH + 8);
}

function drawCategoryBar(doc, y, name, X) {
  const rowH = computeCategoryBarHeight(doc, name, X);
  withDisabledAutoPageBreak(doc, () => {
    doc.strokeColor(BORDER).lineWidth(0.5);
    doc.rect(X.x0, y, X.xEnd - X.x0, rowH).fillAndStroke(PINK_LIGHT, BORDER);
    doc.font("Helvetica-Bold").fontSize(10);
    const label = (name || "-").toUpperCase();
    const textH = doc.heightOfString(label, {
      width: X.xEnd - X.x0 - 12,
      align: "center",
    });
    doc
      .fillColor("#111111")
      .text(label, X.x0 + 6, y + (rowH - textH) / 2, {
        width: X.xEnd - X.x0 - 12,
        align: "center",
      });
    doc.font("Helvetica").fillColor(GREY_TEXT);
  });
  return y + rowH;
}

function computeSubGroupHeight(doc, groupName, X) {
  doc.font("Helvetica-Bold").fontSize(9);
  const textH = doc.heightOfString(groupName || "-", {
    width: X.xEnd - X.x1 - 12,
  });
  return Math.max(MIN_ROW_H, textH + 14);
}

function drawSubGroupRow(doc, y, roman, groupName, COL, X) {
  const rowH = computeSubGroupHeight(doc, groupName, X);
  withDisabledAutoPageBreak(doc, () => {
    doc.strokeColor(BORDER).lineWidth(0.5);
    doc.rect(X.x0, y, X.xEnd - X.x0, rowH).fillAndStroke(SUBGROUP_BG, BORDER);
    doc.moveTo(X.x1, y).lineTo(X.x1, y + rowH).stroke(BORDER);

    doc.font("Helvetica-Bold").fontSize(9).fillColor(GREY_TEXT);
    doc.text(roman, X.x0, y + 10, { width: COL.no, align: "center" });
    doc.text(groupName || "-", X.x1 + 6, y + 10, { width: X.xEnd - X.x1 - 12 });
  });
  return y + rowH;
}

function photoGridHeight(photoCount) {
  if (!photoCount) return 0;
  const rows = Math.ceil(photoCount / PHOTO_COLS);
  return rows * PHOTO_H + (rows + 1) * PHOTO_GAP;
}

function computePhotoRowsCapacity(maxHeight) {
  if (maxHeight < PHOTO_H + PHOTO_GAP * 2) return 0;
  return Math.max(0, Math.floor((maxHeight - PHOTO_GAP) / (PHOTO_H + PHOTO_GAP)));
}

function computeTextBlockHeight(doc, item, COL, isContinuation = false) {
  if (item.hasChildren) {
    doc.font("Helvetica-Bold").fontSize(8);
    const titleH = doc.heightOfString(item.name || "-", {
      width: COL.pekerjan + COL.foto - 8,
    });
    return Math.max(MIN_ROW_H, titleH + 12);
  }

  const indent = item.isChild ? 10 : 4;
  const nameWidth = COL.pekerjan - indent - 4;
  doc.font("Helvetica").fontSize(8);
  const nameH = doc.heightOfString(item.name || "-", { width: nameWidth });
  let subconMetaH = 0;
  if (!isContinuation && item.subconMeta) {
    doc.font("Helvetica-Oblique").fontSize(6.5);
    subconMetaH = 2 + doc.heightOfString(String(item.subconMeta), { width: nameWidth });
  }

  if (isContinuation) {
    doc.font("Helvetica-Oblique").fontSize(7);
    const contH = doc.heightOfString("(lanjutan foto)", { width: nameWidth });
    return Math.max(MIN_ROW_H, nameH + 2 + contH + 12);
  }

  doc.font("Helvetica").fontSize(6.5);
  const statusH = doc.heightOfString(item.status || "", {
    width: COL.status - 4,
    align: "center",
  });
  return Math.max(MIN_ROW_H, nameH + subconMetaH + 12, statusH + 12);
}

function computeMinFirstChunkHeight(doc, item, COL) {
  if (item.hasChildren) {
    return computeTextBlockHeight(doc, item, COL, false);
  }
  const textH = computeTextBlockHeight(doc, item, COL, false);
  const photos = item.photos || [];
  const firstPhotoRowH = photos.length > 0 ? photoGridHeight(1) : 0;
  return Math.max(textH, firstPhotoRowH);
}

function computeFirstItemUnitHeight(doc, items, COL) {
  if (!items || items.length === 0) return 0;
  const first = items[0];
  const firstMin = computeMinFirstChunkHeight(doc, first, COL);
  const second = items[1];
  if (
    first.hasChildren &&
    second &&
    second.isChild &&
    (second.parentBvItemId === first.id || second.parentId === first.rabItemId)
  ) {
    return firstMin + computeMinFirstChunkHeight(doc, second, COL);
  }
  return firstMin;
}

function drawPhotoCells(doc, y, rowH, photos, COL, X, resolvePhotoPath) {
  if (!photos || photos.length === 0) {
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor("#999999")
      .text("Tidak ada foto", X.x2, y + rowH / 2 - 4, {
        width: COL.foto,
        align: "center",
      });
    return;
  }

  photos.forEach((photo, i) => {
    const col = i % PHOTO_COLS;
    const row = Math.floor(i / PHOTO_COLS);
    const px = X.x2 + PHOTO_GAP + col * (PHOTO_W + PHOTO_GAP);
    const py = y + PHOTO_GAP + row * (PHOTO_H + PHOTO_GAP);
    const filePath = resolvePhotoPath(photo);

    if (filePath) {
      try {
        doc.rect(px, py, PHOTO_W, PHOTO_H).fillAndStroke("#f8fafc", PHOTO_BORDER);
        doc.image(filePath, px + 1, py + 1, {
          fit: [PHOTO_W - 2, PHOTO_H - 2],
          align: "center",
          valign: "center",
        });
        doc.strokeColor(PHOTO_BORDER).lineWidth(0.5).rect(px, py, PHOTO_W, PHOTO_H).stroke();
        return;
      } catch (_err) {
        // Fallback ke kotak error jika file corrupt / tidak valid sebagai gambar
      }
    }

    doc
      .strokeColor(PHOTO_BORDER)
      .lineWidth(0.5)
      .rect(px, py, PHOTO_W, PHOTO_H)
      .fillAndStroke("#f8fafc", PHOTO_BORDER);
    doc
      .font("Helvetica-Oblique")
      .fontSize(7.5)
      .fillColor("#999999")
      .text("Foto tidak ditemukan", px + 4, py + PHOTO_H / 2 - 4, {
        width: PHOTO_W - 8,
        align: "center",
      });
  });

  doc.strokeColor(BORDER).lineWidth(0.5).fillColor(GREY_TEXT).font("Helvetica");
}

function drawItemChunkRow(doc, y, rowH, item, no, photos, COL, X, options = {}) {
  const {
    isContinuation = false,
    resolvePhotoPath = defaultResolvePhotoPath,
  } = options;

  withDisabledAutoPageBreak(doc, () => {
    doc.strokeColor(BORDER).lineWidth(0.5);

    if (item.hasChildren) {
      doc.rect(X.x0, y, X.xEnd - X.x0, rowH).fillAndStroke(PARENT_BG, BORDER);

      [X.x0, X.x1, X.x3, X.x4, X.x5, X.x6, X.x7, X.xEnd].forEach((x) => {
        doc.moveTo(x, y).lineTo(x, y + rowH).stroke(BORDER);
      });
      doc.moveTo(X.x0, y + rowH).lineTo(X.xEnd, y + rowH).stroke(BORDER);

      doc.font("Helvetica-Bold").fontSize(8).fillColor(GREY_TEXT);
      doc.text(String(no), X.x0, y + 6, { width: COL.no, align: "center" });
      doc.text(item.name || "-", X.x1 + 4, y + 6, {
        width: COL.pekerjan + COL.foto - 8,
      });
      return;
    }

    // Garis horizontal atas & bawah serta seluruh pembatas kolom vertikal
    doc.moveTo(X.x0, y).lineTo(X.xEnd, y).stroke(BORDER);
    [X.x0, X.x1, X.x2, X.x3, X.x4, X.x5, X.x6, X.x7, X.xEnd].forEach((x) => {
      doc.moveTo(x, y).lineTo(x, y + rowH).stroke(BORDER);
    });
    doc.moveTo(X.x0, y + rowH).lineTo(X.xEnd, y + rowH).stroke(BORDER);

    const indent = item.isChild ? 10 : 4;
    const nameWidth = COL.pekerjan - indent - 4;

    if (!isContinuation) {
      doc.font("Helvetica").fontSize(8).fillColor(GREY_TEXT);
      doc.text(String(no), X.x0, y + 6, { width: COL.no, align: "center" });
      const nameH = doc.heightOfString(item.name || "-", { width: nameWidth });
      doc.text(item.name || "-", X.x1 + indent, y + 6, { width: nameWidth });
      if (item.subconMeta) {
        doc
          .font("Helvetica-Oblique")
          .fontSize(6.5)
          .fillColor(MUTED_TEXT)
          .text(String(item.subconMeta), X.x1 + indent, y + 6 + nameH + 2, {
            width: nameWidth,
          });
      }
    } else {
      doc.font("Helvetica").fontSize(8).fillColor(GREY_TEXT);
      const nameH = doc.heightOfString(item.name || "-", { width: nameWidth });
      doc.text(item.name || "-", X.x1 + indent, y + 6, { width: nameWidth });
      doc
        .font("Helvetica-Oblique")
        .fontSize(7)
        .fillColor(MUTED_TEXT)
        .text("(lanjutan foto)", X.x1 + indent, y + 6 + nameH + 2, {
          width: nameWidth,
        });
    }

    drawPhotoCells(doc, y, rowH, photos, COL, X, resolvePhotoPath);

    if (!isContinuation) {
      doc.fillColor(GREY_TEXT).font("Helvetica").fontSize(8);
      doc.text(formatNumber(item.volNow), X.x3, y + 6, {
        width: COL.vol,
        align: "center",
      });
      doc.text(formatPercent(item.weight) + "%", X.x4, y + 6, {
        width: COL.bobot,
        align: "center",
      });
      doc.text(formatPercent(item.progNow) + "%", X.x5, y + 6, {
        width: COL.progNow,
        align: "center",
      });
      doc.text(formatPercent(item.rekapProgress) + "%", X.x6, y + 6, {
        width: COL.progRekap,
        align: "center",
      });
      doc.fontSize(6.5).text(item.status || "-", X.x7 + 2, y + 6, {
        width: COL.status - 4,
        align: "center",
      });
    }
  });
}

function drawItemRowWithSplit({
  doc,
  currentY,
  item,
  noToPrint,
  COL,
  X,
  pageBottom,
  nextItem,
  addPageAndHeader,
  resolvePhotoPath,
}) {
  const maxFreshPageHeight = pageBottom - MARGIN - TABLE_HEADER_H;

  if (item.hasChildren) {
    const rowH = computeTextBlockHeight(doc, item, COL, false);
    const isNextDirectChild =
      nextItem &&
      nextItem.isChild &&
      (nextItem.parentBvItemId === item.id || nextItem.parentId === item.rabItemId);

    if (isNextDirectChild) {
      const minNextH = computeMinFirstChunkHeight(doc, nextItem, COL);
      if (
        currentY + rowH + minNextH > pageBottom &&
        rowH + minNextH <= maxFreshPageHeight
      ) {
        currentY = addPageAndHeader();
      } else if (currentY + rowH > pageBottom) {
        currentY = addPageAndHeader();
      }
    } else if (currentY + rowH > pageBottom) {
      currentY = addPageAndHeader();
    }

    drawItemChunkRow(doc, currentY, rowH, item, noToPrint, [], COL, X, {
      isContinuation: false,
      resolvePhotoPath,
    });
    return currentY + rowH;
  }

  const photos = item.photos || [];
  const textH = computeTextBlockHeight(doc, item, COL, false);
  const fullFotoH = photoGridHeight(photos.length);
  const fullRowH = Math.max(textH, fullFotoH);
  const remaining = pageBottom - currentY;

  if (fullRowH <= remaining) {
    drawItemChunkRow(doc, currentY, fullRowH, item, noToPrint, photos, COL, X, {
      isContinuation: false,
      resolvePhotoPath,
    });
    return currentY + fullRowH;
  }

  const minFirstH = computeMinFirstChunkHeight(doc, item, COL);
  if (photos.length === 0 || remaining < minFirstH) {
    currentY = addPageAndHeader();
  }

  if (photos.length === 0) {
    drawItemChunkRow(doc, currentY, textH, item, noToPrint, [], COL, X, {
      isContinuation: false,
      resolvePhotoPath,
    });
    return currentY + textH;
  }

  let photoIdx = 0;
  let firstChunk = true;

  while (photoIdx < photos.length) {
    let avail = pageBottom - currentY;
    let rowsFit = computePhotoRowsCapacity(avail);
    const chunkTextH = computeTextBlockHeight(doc, item, COL, !firstChunk);

    if (rowsFit < 1 || chunkTextH > avail) {
      currentY = addPageAndHeader();
      avail = pageBottom - currentY;
      rowsFit = Math.max(1, computePhotoRowsCapacity(avail));
    }

    const capacity = rowsFit * PHOTO_COLS;
    const chunkPhotos = photos.slice(photoIdx, photoIdx + capacity);
    const chunkFotoH = photoGridHeight(chunkPhotos.length);
    const chunkRowH = Math.max(chunkTextH, chunkFotoH);

    drawItemChunkRow(
      doc,
      currentY,
      chunkRowH,
      item,
      noToPrint,
      chunkPhotos,
      COL,
      X,
      {
        isContinuation: !firstChunk,
        resolvePhotoPath,
      },
    );

    currentY += chunkRowH;
    photoIdx += chunkPhotos.length;
    firstChunk = false;

    if (photoIdx < photos.length) {
      currentY = addPageAndHeader();
    }
  }

  return currentY;
}

/**
 * Merender dokumen PDF Laporan Join Opname ke writable stream (mis. Express `res`)
 * dengan penyesuaian lebar kertas A4 dan pemecahan baris foto lintas halaman.
 */
function streamJoinOpnamePdf(
  { project, targetDate, fullTitle, categories, extraHeaderRows = [], documentTitle },
  outStream,
  options = {},
) {
  const resolvePhotoPath = options.resolvePhotoPath || defaultResolvePhotoPath;
  const doc = new PDFDocument({
    size: "A4",
    layout: "portrait",
    margin: MARGIN,
    info: {
      Title: documentTitle || fullTitle || "Laporan Join Opname",
    },
  });
  doc.pipe(outStream);

  const PAGE_W = doc.page.width;
  const contentWidth = PAGE_W - MARGIN * 2;
  const COL = buildColumns(contentWidth);
  const X = colX(COL);
  const pageBottom = doc.page.height - MARGIN;
  const maxFreshPageHeight = pageBottom - MARGIN - TABLE_HEADER_H;

  const addPageAndHeader = () => {
    doc.addPage({ size: "A4", layout: "portrait", margin: MARGIN });
    return drawTableHeader(doc, MARGIN, COL, X);
  };

  let currentY = drawHeader(doc, project, contentWidth, targetDate, fullTitle, extraHeaderRows);
  currentY = drawTableHeader(doc, currentY, COL, X);

  (categories || []).forEach((category) => {
    const catBarH = computeCategoryBarHeight(doc, category.name, X);

    if (!category.items || category.items.length === 0) {
      if (currentY + catBarH + MIN_ROW_H > pageBottom) {
        currentY = addPageAndHeader();
      }
      currentY = drawCategoryBar(doc, currentY, category.name, X);

      withDisabledAutoPageBreak(doc, () => {
        doc.strokeColor(BORDER).lineWidth(0.5);
        doc.rect(X.x0, currentY, X.xEnd - X.x0, MIN_ROW_H).stroke(BORDER);
        doc
          .font("Helvetica")
          .fontSize(9)
          .fillColor(GREY_TEXT)
          .text("Tidak ada aktivitas pada periode ini", X.x0, currentY + 10, {
            align: "center",
            width: X.xEnd - X.x0,
          });
      });
      currentY += MIN_ROW_H;
      return;
    }

    const grouped = new Map();
    category.items.forEach((it) => {
      const g = it.groupName || "Tanpa Group";
      if (!grouped.has(g)) grouped.set(g, []);
      grouped.get(g).push(it);
    });

    const groupEntries = Array.from(grouped.entries());
    const [firstGroupName, firstGroupItems] = groupEntries[0];
    const firstSubGroupH = computeSubGroupHeight(doc, firstGroupName, X);
    const firstItemMinH = computeFirstItemUnitHeight(doc, firstGroupItems, COL);
    const neededCatHeader = catBarH + firstSubGroupH + firstItemMinH;

    if (
      (currentY + neededCatHeader > pageBottom &&
        neededCatHeader <= maxFreshPageHeight) ||
      currentY + catBarH + firstSubGroupH > pageBottom
    ) {
      currentY = addPageAndHeader();
    }

    currentY = drawCategoryBar(doc, currentY, category.name, X);

    let groupRomanCounter = 1;
    groupEntries.forEach(([gName, gItems]) => {
      const subGroupH = computeSubGroupHeight(doc, gName, X);
      const firstGroupItemMinH = computeFirstItemUnitHeight(doc, gItems, COL);
      const neededGroup = subGroupH + firstGroupItemMinH;

      if (
        (currentY + neededGroup > pageBottom &&
          neededGroup <= maxFreshPageHeight) ||
        currentY + subGroupH > pageBottom
      ) {
        currentY = addPageAndHeader();
      }

      const roman = toRoman(groupRomanCounter++);
      currentY = drawSubGroupRow(doc, currentY, roman, gName, COL, X);

      let pCounter = 1;
      gItems.forEach((item, idx) => {
        let noToPrint = "-";
        if (item.hasChildren || (!item.hasChildren && !item.isChild)) {
          noToPrint = String(pCounter++);
        }

        const nextItem = gItems[idx + 1] || null;
        currentY = drawItemRowWithSplit({
          doc,
          currentY,
          item,
          noToPrint,
          COL,
          X,
          pageBottom,
          nextItem,
          addPageAndHeader,
          resolvePhotoPath,
        });
      });
    });
  });

  if (!categories || categories.length === 0) {
    if (currentY + 40 > pageBottom) {
      currentY = addPageAndHeader();
    }
    withDisabledAutoPageBreak(doc, () => {
      doc
        .font("Helvetica")
        .fontSize(10)
        .fillColor(GREY_TEXT)
        .text(
          "Tidak ada data progress pada periode ini.",
          X.x0,
          currentY + 20,
          { align: "center", width: contentWidth },
        );
    });
  }

  doc.end();
  return doc;
}

module.exports = {
  MARGIN,
  MIN_ROW_H,
  TABLE_HEADER_H,
  PHOTO_COLS,
  PHOTO_GAP,
  PHOTO_W,
  PHOTO_H,
  fmtDate,
  buildColumns,
  colX,
  photoGridHeight,
  computePhotoRowsCapacity,
  computeTextBlockHeight,
  computeMinFirstChunkHeight,
  streamJoinOpnamePdf,
};
