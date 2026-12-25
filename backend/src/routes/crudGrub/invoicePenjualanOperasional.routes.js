"use strict";

const express = require("express");
const fs = require("fs");
const path = require("path");
const router = express.Router();
const prisma = require("../../lib/prisma");
const { verifyToken } = require("../../middleware/auth");
const { createTransaksiBukuBesar } = require("./glBank.routes.js");
const {
  isProjectLainLainValue,
  projectDisplayName,
} = require("../../lib/projectLainLain");
const PDFDocument = require("pdfkit");

const CREATOR_ROLES = ["OWNER", "FINANCE", "ADMIN"];
const FINANCE_VERIFY_ROLES = ["OWNER", "FINANCE"];
const FINAL_APPROVE_ROLES = ["OWNER", "FINANCE", "ADMIN"];

function getUserId(req) {
  return req.user?.userId || req.user?.id || null;
}

function getUserName(req) {
  return req.user?.name || req.user?.username || req.user?.userId || req.user?.id || "SYSTEM";
}

function hasRole(req, allowed) {
  return Boolean(req.user?.role && allowed.includes(req.user.role));
}

function denyRole(res, allowed) {
  return res.status(403).json({
    error: `Akses ditolak. Hanya role ${allowed.join(", ")} yang diizinkan.`,
  });
}

function num(v, fallback = 0) {
  if (v === null || v === undefined || v === "") return Number(fallback || 0);
  const n = Number(v);
  return Number.isFinite(n) ? n : Number(fallback || 0);
}

function parseDate(v, fallback = new Date()) {
  if (!v) return fallback;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

function derivePayment(jumlahTagihan, jumlahDibayar) {
  const tagihan = Math.max(0, num(jumlahTagihan));
  const dibayar = Math.max(0, num(jumlahDibayar));
  const sisaTagihan = Math.max(0, tagihan - dibayar);
  let statusBayar = "UNPAID";
  if (dibayar >= tagihan && tagihan > 0) statusBayar = "PAID";
  else if (dibayar > 0) statusBayar = "PARTIAL";
  return { jumlahTagihan: tagihan, jumlahDibayar: dibayar, sisaTagihan, statusBayar };
}

function normalizeApprovalStatus(row) {
  if (row?.approvalStatus) return row.approvalStatus;
  if (row?.approvedAt || row?.approvedById) return "APPROVED";
  if (row?.verifiedAt || row?.verifiedById) return "APPROVED_FINANCE";
  return "PENDING";
}

function buildRejectNote(keteranganLama, reason) {
  if (!reason) return keteranganLama || null;
  const stamp = `[REJECT ${new Date().toISOString()}] ${String(reason).trim()}`;
  if (!keteranganLama) return stamp;
  if (String(keteranganLama).includes(stamp)) return keteranganLama;
  return `${keteranganLama}\n${stamp}`;
}

function calcDesignQuotationTotal(quotation) {
  if (!quotation) return 0;
  const part3d = Math.round(num(quotation.item3dVolume) * num(quotation.item3dPrice));
  const part2d = Math.round(num(quotation.item2dVolume) * num(quotation.item2dPrice));
  const partUnit = Math.round(num(quotation.unitCount) * num(quotation.unitPrice));
  const discount = Math.round(num(quotation.discount));
  return Math.max(0, part3d + part2d + partUnit - discount);
}

function getYearBounds(dateInput) {
  const base = parseDate(dateInput);
  const year = base.getFullYear();
  const month = String(base.getMonth() + 1).padStart(2, "0");
  const start = new Date(year, 0, 1, 0, 0, 0, 0);
  const end = new Date(year + 1, 0, 1, 0, 0, 0, 0);
  return { base, year, month, start, end };
}

const MODULE_TO_MODEL = {
  DESAIN: "invoicePenjualanDesain",
  KLIEN: "invoicePenjualanKlien",
  OPERASIONAL: "invoiceOperasional",
};

async function buildNoInvoice(moduleType, tanggal) {
  const moduleKey = String(moduleType || "").toUpperCase();
  const modelName = MODULE_TO_MODEL[moduleKey];
  if (!modelName) throw new Error("Tipe module invoice tidak valid.");

  const { year, month, start, end } = getYearBounds(tanggal);
  const model = prisma[modelName];

  const yearlyCount = await model.count({
    where: {
      tanggal: {
        gte: start,
        lt: end,
      },
    },
  });

  let seq = Math.max(1, yearlyCount + 1);
  for (let i = 0; i < 2000; i += 1) {
    const candidate = `PBY/${month}/${year}/${String(seq).padStart(3, "0")}`;
    const exists = await model.findFirst({ where: { noInvoice: candidate }, select: { id: true } });
    if (!exists) return candidate;
    seq += 1;
  }

  throw new Error("Gagal membuat nomor invoice otomatis. Coba ulangi.");
}

function fmtDateId(dateInput) {
  const d = parseDate(dateInput);
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function fmtRp(v) {
  return `Rp ${Number(v || 0).toLocaleString("id-ID", { maximumFractionDigits: 0 })}`;
}

function resolveDivesLogoPath() {
  const candidates = [
    path.join(process.cwd(), "public/assets/dives.png"),
    path.resolve(__dirname, "../../../public/assets/dives.png"),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function fmtDateShortId(dateInput) {
  const d = parseDate(dateInput);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getDate()}-${months[d.getMonth()]}-${d.getFullYear()}`;
}

function streamSalesInvoicePdf(res, {
  filename,
  noInvoice,
  tanggal,
  projectName,
  projectLocation,
  pihakName,
  refLabelTitle,
  refLabelValue,
  totalDeal,
  currentTagihan,
  sisaTagihanAkhir,
  keterangan,
  lineItems = [],
}) {
  const safeName = String(filename || "invoice").replace(/[^a-zA-Z0-9-_]/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${safeName}.pdf"`);

  const doc = new PDFDocument({ size: "A4", margin: 40 });
  doc.pipe(res);

  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const marginX = 40;
  const contentW = pageW - marginX * 2; // 515

  // 1. Header: Logo kiri, INVOICE + detail kanan
  const logoPath = resolveDivesLogoPath();
  if (logoPath) {
    doc.image(logoPath, marginX, 26, { fit: [195, 58] });
  } else {
    doc.font("Helvetica-Bold").fontSize(22).fillColor("#111827").text("DIVES", marginX, 30);
    doc.font("Helvetica").fontSize(9).fillColor("#374151").text("INTERIOR CONTRACTOR", marginX, 55);
  }

  doc.font("Helvetica-Bold").fontSize(20).fillColor("#1E3A8A").text("INVOICE", 340, 26, { width: 215, align: "right" });

  const drawTopMeta = (lbl, val, yPos) => {
    doc.font("Helvetica").fontSize(9).fillColor("#374151").text(lbl, 330, yPos, { width: 88 });
    doc.text(":", 418, yPos, { width: 10 });
    doc.font("Helvetica").fontSize(9).fillColor("#111827").text(val || "-", 428, yPos, { width: 127, align: "right" });
  };

  drawTopMeta("No Invoice", noInvoice, 56);
  drawTopMeta("Tanggal Invoice", fmtDateShortId(tanggal), 70);
  drawTopMeta(refLabelTitle || "No SPK", refLabelValue || "-", 84);

  // 2. Blok Info Perusahaan & Tagihan Untuk
  let y = 116;
  const leftInfoW = 240;
  const rightInfoX = 305;
  const rightInfoW = contentW - (rightInfoX - marginX); // 250

  doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#111827").text("Info Perusahaan", marginX, y);
  doc.moveTo(marginX, y + 13).lineTo(marginX + leftInfoW, y + 13).lineWidth(0.7).strokeColor("#374151").stroke();

  doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#111827").text("Tagihan Untuk", rightInfoX, y);
  doc.moveTo(rightInfoX, y + 13).lineTo(rightInfoX + rightInfoW, y + 13).lineWidth(0.7).strokeColor("#374151").stroke();

  y += 18;
  doc.font("Helvetica").fontSize(9).fillColor("#1F2937");
  doc.text("PT. DIVES JAYA PERKASA", marginX, y, { width: leftInfoW });
  doc.text("Jl. Bulak Rukem Timur I No. 160, Surabaya", marginX, y + 13, { width: leftInfoW });
  doc.text("Telp. 0813 8813 134", marginX, y + 32, { width: leftInfoW });

  const clientNameStr = String(pihakName || "-");
  const locStr = String(projectLocation || projectName || "-");
  doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#111827").text(clientNameStr, rightInfoX, y, { width: rightInfoW });
  const cNameH = doc.heightOfString(clientNameStr, { width: rightInfoW });
  doc.font("Helvetica").fontSize(9).fillColor("#1F2937").text(locStr, rightInfoX, y + cNameH + 3, { width: rightInfoW });

  y += Math.max(58, cNameH + doc.heightOfString(locStr, { width: rightInfoW }) + 26);

  // 3. Baris Judul Tabel + Total Deal
  doc.font("Helvetica").fontSize(9.5).fillColor("#111827").text("Rincian Pembayaran Sebagai Berikut :", marginX, y + 4);
  doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#111827").text("Total Deal", 370, y + 4, { width: 70 });
  doc.text(fmtRp(totalDeal), 440, y + 4, { width: 115, align: "right" });
  doc.moveTo(368, y + 18).lineTo(marginX + contentW, y + 18).lineWidth(0.7).strokeColor("#374151").stroke();

  y += 22;

  // 4. Tabel Rincian (No. Invoice | Tanggal Invoice | Keterangan | Jumlah)
  const colInvW = 95;
  const colTglW = 92;
  const colJmlW = 112;
  const colKetW = contentW - colInvW - colTglW - colJmlW; // 216

  const xInv = marginX;
  const xTgl = xInv + colInvW;
  const xKet = xTgl + colTglW;
  const xJml = xKet + colKetW;

  const drawTableHeader = (yPos) => {
    doc.rect(marginX, yPos, contentW, 24).fill("#172554");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(9);
    doc.text("No. Invoice", xInv + 6, yPos + 7, { width: colInvW - 10, align: "center" });
    doc.text("Tanggal Invoice", xTgl + 6, yPos + 7, { width: colTglW - 10, align: "center" });
    doc.text("Keterangan", xKet + 8, yPos + 7, { width: colKetW - 14, align: "center" });
    doc.text("Jumlah", xJml + 4, yPos + 7, { width: colJmlW - 12, align: "center" });
    return yPos + 24;
  };

  y = drawTableHeader(y);

  const safeItems = Array.isArray(lineItems) && lineItems.length > 0
    ? lineItems
    : [{
        noInvoice,
        tanggal,
        keterangan: "-",
        jumlah: num(currentTagihan),
        isCurrent: true,
      }];

  safeItems.forEach((item, idx) => {
    const ketStr = String(item.keterangan || "-");
    const ketH = doc.font(item.isCurrent ? "Helvetica-Bold" : "Helvetica").fontSize(9).heightOfString(ketStr, { width: colKetW - 14 });
    const rowH = Math.max(22, ketH + 10);

    if (y + rowH > pageH - 165) {
      doc.addPage();
      y = 40;
      y = drawTableHeader(y);
    }

    const rowBg = item.isCurrent ? "#EFF6FF" : idx % 2 === 1 ? "#E5E7EB" : "#F3F4F6";
    doc.rect(marginX, y, contentW, rowH).fill(rowBg);

    doc.font(item.isCurrent ? "Helvetica-Bold" : "Helvetica").fontSize(9).fillColor("#111827");
    doc.text(item.noInvoice || "-", xInv + 6, y + 6, { width: colInvW - 10, align: "center" });
    doc.text(fmtDateShortId(item.tanggal), xTgl + 6, y + 6, { width: colTglW - 10, align: "center" });
    doc.text(ketStr, xKet + 8, y + 6, { width: colKetW - 14 });
    doc.text(fmtRp(item.jumlah), xJml + 4, y + 6, { width: colJmlW - 12, align: "right" });

    y += rowH;
  });

  // Baris kosong pelengkap agar tampilan tabel proporsional seperti template resmi
  const minEmptyRows = Math.max(0, 5 - safeItems.length);
  for (let i = 0; i < minEmptyRows; i++) {
    const idx = safeItems.length + i;
    const rowBg = idx % 2 === 1 ? "#E5E7EB" : "#F3F4F6";
    doc.rect(marginX, y, contentW, 20).fill(rowBg);
    y += 20;
  }

  y += 10;

  // 5. TOTAL & SISA TAGIHAN (kanan)
  if (y + 125 > pageH - 40) {
    doc.addPage();
    y = 40;
  }

  doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#111827");
  doc.text("TOTAL", 370, y, { width: 70, align: "right" });
  doc.text(fmtRp(currentTagihan), 445, y, { width: 110, align: "right" });

  doc.text("SISA TAGIHAN", 340, y + 16, { width: 100, align: "right" });
  doc.text(fmtRp(sisaTagihanAkhir), 445, y + 16, { width: 110, align: "right" });

  // 6. Kotak Keterangan di kiri bawah
  const ketY = y + 36;
  const ketText = String(keterangan || "-");
  const ketBoxH = Math.max(62, doc.font("Helvetica").fontSize(9).heightOfString(ketText, { width: 225 }) + 20);

  doc.font("Helvetica-Bold").fontSize(9).fillColor("#111827").text("Keterangan :", marginX, ketY);
  doc.rect(marginX, ketY + 14, 240, ketBoxH).strokeColor("#374151").lineWidth(0.7).stroke();
  doc.font("Helvetica").fontSize(9).fillColor("#1F2937").text(ketText, marginX + 8, ketY + 22, { width: 224, lineGap: 2 });

  doc.font("Helvetica").fontSize(8).fillColor("#9CA3AF").text(
    "Dokumen ini dihasilkan secara otomatis oleh sistem PT Dives Jaya Perkasa dan sah sebagai bukti penagihan.",
    marginX,
    pageH - 36,
    { align: "center", width: contentW }
  );

  doc.end();
}

function streamInvoicePdf(res, {
  filename,
  title,
  subtitle,
  noInvoice,
  tanggal,
  projectName,
  pihakName,
  statusApproval,
  statusBayar,
  rekeningLabel,
  tipeRekeningLabel,
  jumlahTagihan,
  jumlahDibayar,
  sisaTagihan,
  keterangan,
}) {
  const safeName = String(filename || "invoice").replace(/[^a-zA-Z0-9-_]/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${safeName}.pdf"`);

  const doc = new PDFDocument({ size: "A4", margin: 40 });
  doc.pipe(res);

  doc.save();
  doc.rect(0, 0, doc.page.width, 115).fill("#111827");
  doc.fillColor("#FBBF24").fontSize(11).text("PENAGIHAN INVOICE", 40, 28);
  doc.fillColor("#FFFFFF").fontSize(24).font("Helvetica-Bold").text(title || "INVOICE", 40, 44);
  doc.fontSize(12).font("Helvetica").fillColor("#D1D5DB").text(subtitle || "", 40, 78);
  doc.restore();

  doc.fillColor("#111827").font("Helvetica-Bold").fontSize(12).text("Informasi Invoice", 40, 132);

  const leftX = 40;
  const rightX = 310;
  let y = 156;
  const labelW = 102;
  const valueW = 152;

  const drawLabelValue = (x, yPos, label, value) => {
    const valStr = String(value || "-");
    doc.font("Helvetica").fontSize(10).fillColor("#6B7280").text(label, x, yPos, { width: labelW });
    doc.font("Helvetica-Bold").fontSize(10.5).fillColor("#111827").text(valStr, x + labelW + 4, yPos, { width: valueW });
    const lh = doc.font("Helvetica").fontSize(10).heightOfString(label, { width: labelW });
    const vh = doc.font("Helvetica-Bold").fontSize(10.5).heightOfString(valStr, { width: valueW });
    return Math.max(lh, vh);
  };

  const drawInfoRow = (lLabel, lVal, rLabel, rVal) => {
    const hLeft = drawLabelValue(leftX, y, lLabel, lVal);
    const hRight = drawLabelValue(rightX, y, rLabel, rVal);
    y += Math.max(20, hLeft + 6, hRight + 6);
  };

  drawInfoRow("No Invoice", noInvoice, "Tanggal", fmtDateId(tanggal));
  drawInfoRow("Project", projectName || "-", "Pihak", pihakName || "-");
  drawInfoRow("Status Approval", statusApproval || "-", "Status Bayar", statusBayar || "-");
  drawInfoRow("Rekening", rekeningLabel || "-", "Tipe Rekening", tipeRekeningLabel || "-");

  const boxY = y + 16;
  doc.roundedRect(40, boxY, 515, 120, 10).fillAndStroke("#FFFBEB", "#E5E7EB");
  doc.fillColor("#111827").font("Helvetica-Bold").fontSize(11).text("Ringkasan Nominal", 56, boxY + 16);

  const moneyLine = (label, value, yPos, emphasize = false) => {
    doc.font("Helvetica").fontSize(10).fillColor("#6B7280").text(label, 56, yPos);
    doc.font(emphasize ? "Helvetica-Bold" : "Helvetica").fontSize(emphasize ? 13 : 11).fillColor("#111827").text(fmtRp(value), 360, yPos - (emphasize ? 2 : 0), { width: 180, align: "right" });
  };

  moneyLine("Jumlah Tagihan", jumlahTagihan, boxY + 42);
  moneyLine("Jumlah Dibayar", jumlahDibayar, boxY + 66);
  moneyLine("Sisa", sisaTagihan, boxY + 90, true);

  const ketY = boxY + 140;
  doc.font("Helvetica-Bold").fontSize(11).fillColor("#111827").text("Keterangan", 40, ketY);
  doc.roundedRect(40, ketY + 18, 515, 78, 8).stroke("#E5E7EB");
  doc.font("Helvetica").fontSize(10).fillColor("#374151").text(keterangan || "-", 50, ketY + 28, { width: 495, lineGap: 2 });

  doc.font("Helvetica").fontSize(9).fillColor("#9CA3AF").text("Dokumen ini dihasilkan otomatis dari sistem dan valid untuk kebutuhan penagihan.", 40, 760, { align: "center", width: 515 });

  doc.end();
}

async function resolveRekeningInfo(rekeningBankId) {
  if (!rekeningBankId) return { rekening: null, namaAkun: null };
  const rekening = await prisma.masterRekeningBank.findUnique({
    where: { id: rekeningBankId },
    select: { id: true, namaRekening: true, nomorRekening: true, tipeRekeningId: true },
  });
  if (!rekening) return { rekening: null, namaAkun: null };
  return {
    rekening,
    namaAkun: `${rekening.namaRekening} - ${rekening.nomorRekening}`,
  };
}

async function postToGl({
  req,
  tanggal,
  tipeAkun,
  rekeningBankId,
  tipeRekeningId,
  jenis,
  nominal,
  noReferensi,
  pihak,
  keterangan,
  projectId,
  sumberTransaksi = "SISTEM",
}) {
  const resolvedNominal = num(nominal);
  if (resolvedNominal <= 0) {
    throw new Error("Nominal posting harus lebih dari 0.");
  }

  const rekeningInfo = await resolveRekeningInfo(rekeningBankId);
  const namaAkun =
    rekeningInfo.namaAkun ||
    (String(tipeAkun || "").toUpperCase() === "BANK" ? "Bank" : "Kas");

  let validCreatedById = null;
  const userId = getUserId(req);
  if (userId) {
    const user = await prisma.user
      .findUnique({ where: { id: userId }, select: { id: true } })
      .catch(() => null);
    if (user) validCreatedById = user.id;
  }

  return createTransaksiBukuBesar({
    tanggal: parseDate(tanggal),
    tipeAkun: String(tipeAkun || "").toUpperCase() === "BANK" || rekeningInfo.rekening ? "BANK" : "KAS",
    namaAkun,
    jenis,
    nominal: resolvedNominal,
    noReferensi,
    pihak,
    keterangan,
    tipeRekeningId: tipeRekeningId || rekeningInfo.rekening?.tipeRekeningId || null,
    projectId: projectId || null,
    rekeningBankId: rekeningInfo.rekening?.id || null,
    sumberTransaksi,
    createdById: validCreatedById,
  });
}

const includeDesain = {
  project: { select: { id: true, name: true, location: true, client: { select: { id: true, name: true } } } },
  designQuotation: true,
  rekeningBank: { select: { id: true, namaRekening: true, nomorRekening: true, namaBank: true, tipeRekeningId: true } },
  tipeRekening: { select: { id: true, namaTipe: true } },
  createdBy: { select: { id: true, name: true, role: true } },
  verifiedBy: { select: { id: true, name: true, role: true } },
  approvedBy: { select: { id: true, name: true, role: true } },
  postedBy: { select: { id: true, name: true, role: true } },
  glTransaksi: true,
};

const includeKlien = {
  project: { select: { id: true, name: true, location: true, client: { select: { id: true, name: true } } } },
  client: true,
  spkContract: { include: { terms: { orderBy: { order: "asc" } } } },
  spkTerm: true,
  rekeningBank: { select: { id: true, namaRekening: true, nomorRekening: true, namaBank: true, tipeRekeningId: true } },
  tipeRekening: { select: { id: true, namaTipe: true } },
  createdBy: { select: { id: true, name: true, role: true } },
  verifiedBy: { select: { id: true, name: true, role: true } },
  approvedBy: { select: { id: true, name: true, role: true } },
  postedBy: { select: { id: true, name: true, role: true } },
  glTransaksi: true,
};

const includeOperasional = {
  project: { select: { id: true, name: true, client: { select: { id: true, name: true } } } },
  rekeningBank: { select: { id: true, namaRekening: true, nomorRekening: true, namaBank: true, tipeRekeningId: true } },
  tipeRekening: { select: { id: true, namaTipe: true } },
  createdBy: { select: { id: true, name: true, role: true } },
  verifiedBy: { select: { id: true, name: true, role: true } },
  approvedBy: { select: { id: true, name: true, role: true } },
  postedBy: { select: { id: true, name: true, role: true } },
  // Data pengajuan tagihan (Pelaksana)
  labelTagihan: { select: { id: true, nama: true, isDefault: true, urutan: true } },
  pengaju: { select: { id: true, name: true, role: true } },
  rejectedBy: { select: { id: true, name: true, role: true } },
  glTransaksi: true,
};

router.use(verifyToken);

// ============================================================
// LOOKUP
// ============================================================
router.get("/invoice-penjualan/lookup/projects", async (req, res) => {
  try {
    const projects = await prisma.project.findMany({
      select: { id: true, name: true, clientId: true, client: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(projects);
  } catch (error) {
    console.error("Lookup projects invoice penjualan error:", error);
    res.status(500).json({ error: "Gagal mengambil daftar proyek." });
  }
});

router.get("/invoice-penjualan/lookup/design-quotations", async (req, res) => {
  try {
    const { projectId } = req.query;
    if (!projectId) return res.status(400).json({ error: "projectId wajib diisi." });

    const rows = await prisma.designQuotation.findMany({
      where: { projectId: String(projectId) },
      orderBy: { quotationDate: "desc" },
      include: {
        project: { select: { id: true, name: true, client: { select: { id: true, name: true } } } },
      },
    });

    const quotationIds = rows.map((r) => r.id);
    const paidAgg =
      quotationIds.length > 0
        ? await prisma.invoicePenjualanDesain.groupBy({
            by: ["designQuotationId"],
            where: {
              designQuotationId: { in: quotationIds },
              approvalStatus: { not: "REJECTED" },
            },
            _sum: { jumlahDibayar: true },
          })
        : [];
    const paidMap = new Map(paidAgg.map((r) => [r.designQuotationId, num(r._sum?.jumlahDibayar)]));

    const mapped = rows.map((row) => {
      const totalQuotation = calcDesignQuotationTotal(row);
      const paidAmount = paidMap.get(row.id) || 0;
      const remainingAmount = Math.max(0, totalQuotation - paidAmount);
      return {
        ...row,
        totalQuotation,
        paidAmount,
        remainingAmount,
      };
    });

    res.json(mapped);
  } catch (error) {
    console.error("Lookup design quotation error:", error);
    res.status(500).json({ error: "Gagal mengambil data quotation desain." });
  }
});

router.get("/invoice-penjualan/lookup/spk-contracts", async (req, res) => {
  try {
    const { projectId } = req.query;
    if (!projectId) return res.status(400).json({ error: "projectId wajib diisi." });

    const contracts = await prisma.spkContract.findMany({
      where: { projectId: String(projectId), type: "CLIENT" },
      include: {
        project: { select: { id: true, name: true, client: { select: { id: true, name: true } } } },
        terms: { orderBy: { order: "asc" } },
      },
      orderBy: { createdAt: "desc" },
    });

    // Pastikan kontrak SPK yang memiliki retensi juga memiliki baris SpkTerm (kind: RETENTION)
    // agar total termin pada dropdown Invoice Penjualan Klien genap 100%.
    for (const contract of contracts) {
      const retPercent = num(contract.retentionPercent);
      const retAmount =
        num(contract.retentionAmount) > 0
          ? num(contract.retentionAmount)
          : retPercent > 0
            ? Math.round((num(contract.contractValue) * retPercent) / 100)
            : 0;
      if (retPercent <= 0 && retAmount <= 0) continue;

      const termsArr = Array.isArray(contract.terms) ? contract.terms : [];
      const existingRet = termsArr.find((t) => t.kind === "RETENTION");
      const retLabel = `Retensi (${retPercent}%)`;

      if (!existingRet) {
        const maxOrder = termsArr.reduce((max, t) => Math.max(max, Number(t.order || 0)), -1);
        const createdRet = await prisma.spkTerm.create({
          data: {
            contractId: contract.id,
            kind: "RETENTION",
            label: retLabel,
            percent: retPercent,
            amount: retAmount,
            dueDescription: "Masa Retensi / Setelah BAST-2",
            order: maxOrder + 1,
            status: "PENDING",
          },
        });
        termsArr.push(createdRet);
        contract.terms = termsArr;
      } else if (num(existingRet.amount) !== retAmount || num(existingRet.percent) !== retPercent) {
        const invCount = await prisma.invoicePenjualanKlien.count({
          where: { spkTermId: existingRet.id, approvalStatus: { not: "REJECTED" } },
        });
        if (invCount === 0) {
          const updatedRet = await prisma.spkTerm.update({
            where: { id: existingRet.id },
            data: {
              label: existingRet.label || retLabel,
              percent: retPercent,
              amount: retAmount,
            },
          });
          Object.assign(existingRet, updatedRet);
        }
      }
    }

    const termIds = contracts.flatMap((c) => (c.terms || []).map((t) => t.id));
    const paidAgg =
      termIds.length > 0
        ? await prisma.invoicePenjualanKlien.groupBy({
            by: ["spkTermId"],
            where: {
              spkTermId: { in: termIds },
              approvalStatus: { not: "REJECTED" },
            },
            _sum: { jumlahDibayar: true },
          })
        : [];
    const paidMap = new Map(paidAgg.map((r) => [r.spkTermId, num(r._sum?.jumlahDibayar)]));

    res.json(
      contracts.map((contract) => ({
        ...contract,
        contractValue: num(contract.contractValue),
        retentionPercent: num(contract.retentionPercent),
        retentionAmount: num(contract.retentionAmount),
        terms: (contract.terms || []).map((term) => {
          const termAmount = num(term.amount);
          const paidAmount = paidMap.get(term.id) || 0;
          const remainingAmount = Math.max(0, termAmount - paidAmount);
          return {
            ...term,
            amount: termAmount,
            paidAmount,
            remainingAmount,
            percent: num(term.percent),
          };
        }),
      }))
    );
  } catch (error) {
    console.error("Lookup SPK contract error:", error);
    res.status(500).json({ error: "Gagal mengambil data SPK klien." });
  }
});

router.get("/invoice-penjualan/lookup/next-no-invoice", async (req, res) => {
  try {
    const moduleType = String(req.query.type || "").toUpperCase();
    if (!["DESAIN", "KLIEN", "OPERASIONAL"].includes(moduleType)) {
      return res.status(400).json({ error: "type wajib salah satu: DESAIN, KLIEN, OPERASIONAL." });
    }
    const tanggal = req.query.tanggal ? parseDate(req.query.tanggal) : new Date();
    const noInvoice = await buildNoInvoice(moduleType, tanggal);
    return res.json({ type: moduleType, noInvoice, tanggal });
  } catch (error) {
    console.error("Lookup nomor invoice otomatis error:", error);
    return res.status(500).json({ error: "Gagal generate nomor invoice otomatis." });
  }
});

// ============================================================
// INVOICE PENJUALAN DESAIN
// ============================================================
router.get("/invoice-penjualan/desain", async (req, res) => {
  try {
    const { projectId } = req.query;
    const rows = await prisma.invoicePenjualanDesain.findMany({
      where: projectId ? { projectId: String(projectId) } : undefined,
      include: includeDesain,
      orderBy: { createdAt: "desc" },
    });

    res.json(rows.map((r) => ({ ...r, approvalStatus: normalizeApprovalStatus(r) })));
  } catch (error) {
    console.error("List invoice penjualan desain error:", error);
    res.status(500).json({ error: "Gagal mengambil invoice penjualan desain." });
  }
});

router.get("/invoice-penjualan/desain/:id", async (req, res) => {
  try {
    const row = await prisma.invoicePenjualanDesain.findUnique({
      where: { id: req.params.id },
      include: includeDesain,
    });
    if (!row) return res.status(404).json({ error: "Invoice penjualan desain tidak ditemukan." });
    res.json({ ...row, approvalStatus: normalizeApprovalStatus(row) });
  } catch (error) {
    console.error("Detail invoice penjualan desain error:", error);
    res.status(500).json({ error: "Gagal mengambil detail invoice penjualan desain." });
  }
});

router.get("/invoice-penjualan/desain/:id/print-pdf", async (req, res) => {
  try {
    const row = await prisma.invoicePenjualanDesain.findUnique({
      where: { id: req.params.id },
      include: includeDesain,
    });
    if (!row) return res.status(404).json({ error: "Invoice penjualan desain tidak ditemukan." });

    const quotations = await prisma.designQuotation.findMany({
      where: { projectId: row.projectId },
      orderBy: [{ quotationDate: "asc" }, { createdAt: "asc" }],
    });
    const totalDeal =
      quotations.length > 0
        ? quotations.reduce((acc, q) => acc + calcDesignQuotationTotal(q), 0)
        : row.designQuotation
          ? calcDesignQuotationTotal(row.designQuotation)
          : num(row.jumlahTagihan);

    const allDesainInvoices = await prisma.invoicePenjualanDesain.findMany({
      where: {
        projectId: row.projectId,
        approvalStatus: { not: "REJECTED" },
      },
      include: { designQuotation: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    const rowTime = new Date(row.createdAt || 0).getTime();
    const priorPaidInvoices = allDesainInvoices.filter(
      (x) =>
        x.id !== row.id &&
        num(x.jumlahDibayar) > 0 &&
        (new Date(x.createdAt).getTime() < rowTime ||
          (new Date(x.createdAt).getTime() === rowTime && String(x.id) < String(row.id)))
    );

    const cumPaidByQuotation = new Map();
    const lineItems = priorPaidInvoices.map((x) => {
      const qId = x.designQuotationId || "none";
      const nextCum = (cumPaidByQuotation.get(qId) || 0) + num(x.jumlahDibayar);
      cumPaidByQuotation.set(qId, nextCum);
      const qDeal = x.designQuotation ? calcDesignQuotationTotal(x.designQuotation) : num(x.jumlahTagihan);
      const stLabel = qDeal > 0 && nextCum >= qDeal ? "Lunas" : "Sebagian";
      const baseDesc = x.keterangan || (x.designQuotation ? `Jasa Design (${fmtDateShortId(x.designQuotation.quotationDate)})` : "Penjualan Desain");
      return {
        noInvoice: x.noInvoice,
        tanggal: x.tanggal,
        keterangan: `${baseDesc} (${stLabel})`,
        jumlah: num(x.jumlahDibayar),
        isCurrent: false,
      };
    });

    const priorForCurrentRef = row.designQuotationId ? (cumPaidByQuotation.get(row.designQuotationId) || 0) : 0;
    const currentRefDeal = row.designQuotation ? calcDesignQuotationTotal(row.designQuotation) : num(row.jumlahTagihan);
    const totalPaidCurrentRef = priorForCurrentRef + num(row.jumlahDibayar);
    const currentStatusLabel =
      currentRefDeal > 0 && totalPaidCurrentRef >= currentRefDeal
        ? "Lunas"
        : totalPaidCurrentRef > 0
          ? "Sebagian"
          : "Belum Bayar";

    const currentDesc = row.keterangan || (row.designQuotation ? `Jasa Design (${fmtDateShortId(row.designQuotation.quotationDate)})` : "Penjualan Desain");
    const currentDibayar = num(row.jumlahDibayar);
    lineItems.push({
      noInvoice: row.noInvoice,
      tanggal: row.tanggal,
      keterangan: `${currentDesc} (${currentStatusLabel})`,
      jumlah: currentDibayar,
      isCurrent: true,
    });

    const sumPriorPaid = priorPaidInvoices.reduce((acc, x) => acc + num(x.jumlahDibayar), 0);
    const sisaTagihanAkhir = Math.max(0, totalDeal - (sumPriorPaid + currentDibayar));

    return streamSalesInvoicePdf(res, {
      filename: `invoice-desain-${row.noInvoice}`,
      noInvoice: row.noInvoice,
      tanggal: row.tanggal,
      projectName: row.project?.name,
      projectLocation: row.project?.location,
      pihakName: row.project?.client?.name || "Klien",
      refLabelTitle: "Referensi",
      refLabelValue: row.designQuotation
        ? `Quotation (${fmtDateShortId(row.designQuotation.quotationDate)})`
        : "Penjualan Desain",
      totalDeal,
      currentTagihan: currentDibayar,
      sisaTagihanAkhir,
      keterangan: row.keterangan,
      lineItems,
    });
  } catch (error) {
    console.error("Print PDF invoice penjualan desain error:", error);
    return res.status(500).json({ error: "Gagal mencetak PDF invoice penjualan desain." });
  }
});

router.post("/invoice-penjualan/desain", async (req, res) => {
  try {
    if (!hasRole(req, CREATOR_ROLES)) return denyRole(res, CREATOR_ROLES);

    const { projectId, designQuotationId, tanggal, dpNominal, jumlahDibayar, rekeningBankId, tipeRekeningId, keterangan } = req.body;

    if (!projectId || !designQuotationId) {
      return res.status(400).json({ error: "projectId dan designQuotationId wajib diisi." });
    }

    const project = await prisma.project.findUnique({ where: { id: String(projectId) } });
    if (!project) return res.status(404).json({ error: "Project tidak ditemukan." });

    const quotation = await prisma.designQuotation.findFirst({
      where: { id: String(designQuotationId), projectId: String(projectId) },
    });
    if (!quotation) {
      return res.status(400).json({ error: "Design quotation tidak valid untuk project ini." });
    }

    const tanggalInvoice = parseDate(tanggal);
    const defaultTagihan = calcDesignQuotationTotal(quotation);
    const paidAgg = await prisma.invoicePenjualanDesain.aggregate({
      where: {
        designQuotationId: String(designQuotationId),
        approvalStatus: { not: "REJECTED" },
      },
      _sum: { jumlahDibayar: true },
    });
    const remainingAmount = Math.max(0, defaultTagihan - num(paidAgg._sum?.jumlahDibayar));
    if (remainingAmount <= 0) {
      return res.status(400).json({ error: "Quotation desain ini sudah lunas (sisa tagihan Rp 0)." });
    }
    const payment = derivePayment(remainingAmount, jumlahDibayar !== undefined ? jumlahDibayar : 0);
    const noInvoice = await buildNoInvoice("DESAIN", tanggalInvoice);

    const created = await prisma.invoicePenjualanDesain.create({
      data: {
        projectId: String(projectId),
        designQuotationId: String(designQuotationId),
        tanggal: tanggalInvoice,
        noInvoice,
        dpNominal: num(dpNominal),
        rekeningBankId: rekeningBankId || null,
        tipeRekeningId: tipeRekeningId || null,
        jumlahTagihan: payment.jumlahTagihan,
        jumlahDibayar: payment.jumlahDibayar,
        sisaTagihan: payment.sisaTagihan,
        statusBayar: payment.statusBayar,
        approvalStatus: "PENDING",
        keterangan: keterangan || null,
      },
      include: includeDesain,
    });

    res.status(201).json({ message: "Invoice penjualan desain berhasil dibuat.", data: created });
  } catch (error) {
    console.error("Create invoice penjualan desain error:", error);
    if (error.code === "P2002") {
      return res.status(400).json({ error: "Nomor invoice sudah dipakai. Silakan simpan ulang." });
    }
    res.status(500).json({ error: "Gagal membuat invoice penjualan desain." });
  }
});

router.put("/invoice-penjualan/desain/:id", async (req, res) => {
  try {
    if (!hasRole(req, CREATOR_ROLES)) return denyRole(res, CREATOR_ROLES);

    const existing = await prisma.invoicePenjualanDesain.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice penjualan desain tidak ditemukan." });

    if (existing.postedToGl) {
      return res.status(400).json({ error: "Invoice sudah diposting ke GL dan tidak bisa diubah." });
    }

    const nextProjectId = req.body.projectId !== undefined ? req.body.projectId || null : existing.projectId;
    const nextQuotationId = req.body.designQuotationId !== undefined ? req.body.designQuotationId || null : existing.designQuotationId;
    if (!nextProjectId || !nextQuotationId) {
      return res.status(400).json({ error: "Invoice desain wajib terkait Design Quotation." });
    }

    const quotation = await prisma.designQuotation.findFirst({
      where: { id: String(nextQuotationId), projectId: String(nextProjectId) },
    });
    if (!quotation) {
      return res.status(400).json({ error: "Design quotation tidak valid untuk project ini." });
    }

    const totalDeal = calcDesignQuotationTotal(quotation);
    const paidAgg = await prisma.invoicePenjualanDesain.aggregate({
      where: {
        designQuotationId: String(nextQuotationId),
        id: { not: existing.id },
        approvalStatus: { not: "REJECTED" },
      },
      _sum: { jumlahDibayar: true },
    });
    const remainingAmount = Math.max(0, totalDeal - num(paidAgg._sum?.jumlahDibayar));
    if (remainingAmount <= 0) {
      return res.status(400).json({ error: "Quotation desain ini sudah lunas (sisa tagihan Rp 0)." });
    }
    const payment = derivePayment(remainingAmount, req.body.jumlahDibayar !== undefined ? req.body.jumlahDibayar : existing.jumlahDibayar);

    const data = {
      projectId: req.body.projectId !== undefined ? req.body.projectId || null : undefined,
      designQuotationId: req.body.designQuotationId !== undefined ? req.body.designQuotationId || null : undefined,
      tanggal: req.body.tanggal ? parseDate(req.body.tanggal) : undefined,
      dpNominal: req.body.dpNominal !== undefined ? num(req.body.dpNominal) : undefined,
      rekeningBankId: req.body.rekeningBankId !== undefined ? req.body.rekeningBankId || null : undefined,
      tipeRekeningId: req.body.tipeRekeningId !== undefined ? req.body.tipeRekeningId || null : undefined,
      keterangan: req.body.keterangan !== undefined ? req.body.keterangan : undefined,
      jumlahTagihan: payment.jumlahTagihan,
      jumlahDibayar: payment.jumlahDibayar,
      sisaTagihan: payment.sisaTagihan,
      statusBayar: payment.statusBayar,
    };

    const criticalChanged =
      num(payment.jumlahTagihan) !== num(existing.jumlahTagihan) ||
      (req.body.projectId !== undefined && String(req.body.projectId || "") !== String(existing.projectId || "")) ||
      (req.body.designQuotationId !== undefined && String(req.body.designQuotationId || "") !== String(existing.designQuotationId || ""));

    if (criticalChanged && ["APPROVED_FINANCE", "APPROVED"].includes(existing.approvalStatus)) {
      data.approvalStatus = "PENDING";
      data.verifiedById = null;
      data.verifiedAt = null;
      data.approvedById = null;
      data.approvedAt = null;
    }

    const updated = await prisma.invoicePenjualanDesain.update({
      where: { id: req.params.id },
      data,
      include: includeDesain,
    });

    res.json({ message: "Invoice penjualan desain berhasil diupdate.", data: updated });
  } catch (error) {
    console.error("Update invoice penjualan desain error:", error);
    if (error.code === "P2002") {
      return res.status(400).json({ error: "Nomor invoice sudah dipakai." });
    }
    res.status(500).json({ error: "Gagal mengupdate invoice penjualan desain." });
  }
});

router.put("/invoice-penjualan/desain/:id/approve-finance", async (req, res) => {
  try {
    if (!hasRole(req, FINANCE_VERIFY_ROLES)) return denyRole(res, FINANCE_VERIFY_ROLES);

    const existing = await prisma.invoicePenjualanDesain.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });

    if (existing.approvalStatus !== "PENDING") {
      return res.status(400).json({ error: "Hanya invoice berstatus PENDING yang bisa diverifikasi Finance." });
    }

    const updated = await prisma.invoicePenjualanDesain.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: "APPROVED_FINANCE",
        verifiedById: getUserId(req),
        verifiedAt: new Date(),
      },
      include: includeDesain,
    });

    res.json({ message: "Invoice penjualan desain disetujui Finance.", data: updated });
  } catch (error) {
    console.error("Approve finance invoice penjualan desain error:", error);
    res.status(500).json({ error: "Gagal approve finance invoice penjualan desain." });
  }
});

router.put("/invoice-penjualan/desain/:id/approve", async (req, res) => {
  try {
    if (!hasRole(req, FINAL_APPROVE_ROLES)) return denyRole(res, FINAL_APPROVE_ROLES);

    const existing = await prisma.invoicePenjualanDesain.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });

    if (existing.approvalStatus !== "APPROVED_FINANCE") {
      return res.status(400).json({ error: "Invoice harus melalui APPROVED_FINANCE sebelum APPROVED." });
    }

    const updated = await prisma.invoicePenjualanDesain.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: "APPROVED",
        approvedById: getUserId(req),
        approvedAt: new Date(),
      },
      include: includeDesain,
    });

    res.json({ message: "Invoice penjualan desain disetujui final.", data: updated });
  } catch (error) {
    console.error("Approve final invoice penjualan desain error:", error);
    res.status(500).json({ error: "Gagal approve final invoice penjualan desain." });
  }
});

router.put("/invoice-penjualan/desain/:id/reject", async (req, res) => {
  try {
    if (!hasRole(req, FINAL_APPROVE_ROLES)) return denyRole(res, FINAL_APPROVE_ROLES);

    const existing = await prisma.invoicePenjualanDesain.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });
    if (existing.postedToGl) return res.status(400).json({ error: "Invoice sudah diposting ke GL dan tidak bisa ditolak." });

    const updated = await prisma.invoicePenjualanDesain.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: "REJECTED",
        keterangan: buildRejectNote(existing.keterangan, req.body?.reason),
      },
      include: includeDesain,
    });

    res.json({ message: "Invoice penjualan desain ditolak.", data: updated });
  } catch (error) {
    console.error("Reject invoice penjualan desain error:", error);
    res.status(500).json({ error: "Gagal reject invoice penjualan desain." });
  }
});

router.post("/invoice-penjualan/desain/:id/post-gl", async (req, res) => {
  try {
    if (!hasRole(req, FINANCE_VERIFY_ROLES)) return denyRole(res, FINANCE_VERIFY_ROLES);

    const existing = await prisma.invoicePenjualanDesain.findUnique({
      where: { id: req.params.id },
      include: includeDesain,
    });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });
    if (existing.approvalStatus !== "APPROVED") {
      return res.status(400).json({ error: "Invoice harus APPROVED sebelum diposting ke GL." });
    }
    if (existing.postedToGl) return res.status(400).json({ error: "Invoice sudah diposting ke GL." });

    const nominal = num(req.body.nominal, existing.jumlahTagihan);
    const transaksi = await postToGl({
      req,
      tanggal: req.body.tanggal || new Date(),
      tipeAkun: req.body.tipeAkun || (req.body.rekeningBankId || existing.rekeningBankId ? "BANK" : "KAS"),
      rekeningBankId: req.body.rekeningBankId || existing.rekeningBankId || null,
      tipeRekeningId: req.body.tipeRekeningId || existing.tipeRekeningId || null,
      jenis: "MASUK",
      nominal,
      noReferensi: existing.noInvoice,
      pihak: existing.project?.client?.name || existing.project?.name || "Klien",
      keterangan: req.body.keterangan || existing.keterangan || `Posting invoice desain ${existing.noInvoice}`,
      projectId: existing.projectId,
    });

    const payment = derivePayment(existing.jumlahTagihan, Math.max(num(existing.jumlahDibayar), nominal));
    const updated = await prisma.invoicePenjualanDesain.update({
      where: { id: req.params.id },
      data: {
        postedToGl: true,
        postedAt: new Date(),
        postedById: getUserId(req),
        glTransaksiId: transaksi?.id || null,
        jumlahDibayar: payment.jumlahDibayar,
        sisaTagihan: payment.sisaTagihan,
        statusBayar: payment.statusBayar,
      },
      include: includeDesain,
    });

    res.json({ message: "Invoice penjualan desain berhasil diposting ke GL.", data: updated, transaksi });
  } catch (error) {
    console.error("Post GL invoice penjualan desain error:", error);
    res.status(500).json({ error: error.message || "Gagal posting invoice penjualan desain ke GL." });
  }
});

// ============================================================
// INVOICE PENJUALAN KLIEN
// ============================================================
router.get("/invoice-penjualan/klien", async (req, res) => {
  try {
    const { projectId } = req.query;
    const rows = await prisma.invoicePenjualanKlien.findMany({
      where: projectId ? { projectId: String(projectId) } : undefined,
      include: includeKlien,
      orderBy: { createdAt: "desc" },
    });

    res.json(rows.map((r) => ({ ...r, approvalStatus: normalizeApprovalStatus(r) })));
  } catch (error) {
    console.error("List invoice penjualan klien error:", error);
    res.status(500).json({ error: "Gagal mengambil invoice penjualan klien." });
  }
});

router.get("/invoice-penjualan/klien/:id", async (req, res) => {
  try {
    const row = await prisma.invoicePenjualanKlien.findUnique({
      where: { id: req.params.id },
      include: includeKlien,
    });
    if (!row) return res.status(404).json({ error: "Invoice penjualan klien tidak ditemukan." });
    res.json({ ...row, approvalStatus: normalizeApprovalStatus(row) });
  } catch (error) {
    console.error("Detail invoice penjualan klien error:", error);
    res.status(500).json({ error: "Gagal mengambil detail invoice penjualan klien." });
  }
});

router.get("/invoice-penjualan/klien/:id/print-pdf", async (req, res) => {
  try {
    const row = await prisma.invoicePenjualanKlien.findUnique({
      where: { id: req.params.id },
      include: includeKlien,
    });
    if (!row) return res.status(404).json({ error: "Invoice penjualan klien tidak ditemukan." });

    const projectContracts = await prisma.spkContract.findMany({
      where: {
        projectId: row.projectId,
        type: "CLIENT",
        status: { not: "DIBATALKAN" },
      },
      select: { id: true, contractValue: true, spkNumber: true },
    });
    const totalDeal =
      projectContracts.length > 0
        ? projectContracts.reduce((acc, c) => acc + num(c.contractValue), 0)
        : row.spkContract
          ? num(row.spkContract.contractValue)
          : num(row.jumlahTagihan);

    const allKlienInvoices = await prisma.invoicePenjualanKlien.findMany({
      where: {
        projectId: row.projectId,
        approvalStatus: { not: "REJECTED" },
      },
      include: { spkTerm: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    const rowTime = new Date(row.createdAt || 0).getTime();
    const priorPaidInvoices = allKlienInvoices.filter(
      (x) =>
        x.id !== row.id &&
        num(x.jumlahDibayar) > 0 &&
        (new Date(x.createdAt).getTime() < rowTime ||
          (new Date(x.createdAt).getTime() === rowTime && String(x.id) < String(row.id)))
    );

    const cumPaidByTerm = new Map();
    const lineItems = priorPaidInvoices.map((x) => {
      const tId = x.spkTermId || "none";
      const nextCum = (cumPaidByTerm.get(tId) || 0) + num(x.jumlahDibayar);
      cumPaidByTerm.set(tId, nextCum);
      const tDeal = x.spkTerm ? num(x.spkTerm.amount) : num(x.jumlahTagihan);
      const stLabel = tDeal > 0 && nextCum >= tDeal ? "Lunas" : "Sebagian";
      const baseDesc = x.spkTerm?.label || x.termLabel || x.keterangan || "Pembayaran Klien";
      return {
        noInvoice: x.noInvoice,
        tanggal: x.tanggal,
        keterangan: `${baseDesc} (${stLabel})`,
        jumlah: num(x.jumlahDibayar),
        isCurrent: false,
      };
    });

    const priorForCurrentTerm = row.spkTermId ? (cumPaidByTerm.get(row.spkTermId) || 0) : 0;
    const currentTermDeal = row.spkTerm ? num(row.spkTerm.amount) : num(row.jumlahTagihan);
    const totalPaidCurrentTerm = priorForCurrentTerm + num(row.jumlahDibayar);
    const currentStatusLabel =
      currentTermDeal > 0 && totalPaidCurrentTerm >= currentTermDeal
        ? "Lunas"
        : totalPaidCurrentTerm > 0
          ? "Sebagian"
          : "Belum Bayar";

    const currentDesc = row.spkTerm?.label || row.termLabel || row.keterangan || "Tagihan Klien";
    const currentDibayar = num(row.jumlahDibayar);
    lineItems.push({
      noInvoice: row.noInvoice,
      tanggal: row.tanggal,
      keterangan: `${currentDesc} (${currentStatusLabel})`,
      jumlah: currentDibayar,
      isCurrent: true,
    });

    const sumPriorPaid = priorPaidInvoices.reduce((acc, x) => acc + num(x.jumlahDibayar), 0);
    const sisaTagihanAkhir = Math.max(0, totalDeal - (sumPriorPaid + currentDibayar));

    return streamSalesInvoicePdf(res, {
      filename: `invoice-klien-${row.noInvoice}`,
      noInvoice: row.noInvoice,
      tanggal: row.tanggal,
      projectName: row.project?.name,
      projectLocation: row.project?.location,
      pihakName: row.client?.name || row.project?.client?.name || "Klien",
      refLabelTitle: "No SPK",
      refLabelValue: row.spkContract?.spkNumber || "-",
      totalDeal,
      currentTagihan: currentDibayar,
      sisaTagihanAkhir,
      keterangan: row.keterangan,
      lineItems,
    });
  } catch (error) {
    console.error("Print PDF invoice penjualan klien error:", error);
    return res.status(500).json({ error: "Gagal mencetak PDF invoice penjualan klien." });
  }
});

router.post("/invoice-penjualan/klien", async (req, res) => {
  try {
    if (!hasRole(req, CREATOR_ROLES)) return denyRole(res, CREATOR_ROLES);

    const {
      projectId,
      clientId,
      spkContractId,
      spkTermId,
      termLabel,
      tanggal,
      dpNominal,
      jumlahDibayar,
      rekeningBankId,
      tipeRekeningId,
      keterangan,
    } = req.body;

    if (!projectId || !spkTermId) {
      return res.status(400).json({ error: "projectId dan spkTermId wajib diisi." });
    }

    const project = await prisma.project.findUnique({
      where: { id: String(projectId) },
      select: { id: true, clientId: true },
    });
    if (!project) return res.status(404).json({ error: "Project tidak ditemukan." });

    const term = await prisma.spkTerm.findFirst({
      where: {
        id: String(spkTermId),
        contract: { projectId: String(projectId) },
      },
      include: { contract: { select: { id: true, type: true } } },
    });
    if (!term) return res.status(400).json({ error: "SPK term tidak valid untuk project ini." });

    const resolvedContractId = spkContractId || term.contract?.id || null;
    if (resolvedContractId) {
      const contract = await prisma.spkContract.findFirst({
        where: { id: String(resolvedContractId), projectId: String(projectId), type: "CLIENT" },
      });
      if (!contract) return res.status(400).json({ error: "SPK contract tidak valid untuk project ini." });
    }

    const tanggalInvoice = parseDate(tanggal);
    const paidAgg = await prisma.invoicePenjualanKlien.aggregate({
      where: {
        spkTermId: String(spkTermId),
        approvalStatus: { not: "REJECTED" },
      },
      _sum: { jumlahDibayar: true },
    });
    const remainingAmount = Math.max(0, num(term.amount) - num(paidAgg._sum?.jumlahDibayar));
    if (remainingAmount <= 0) {
      return res.status(400).json({ error: "Termin SPK ini sudah lunas (sisa tagihan Rp 0)." });
    }
    const payment = derivePayment(remainingAmount, jumlahDibayar !== undefined ? jumlahDibayar : 0);
    const noInvoice = await buildNoInvoice("KLIEN", tanggalInvoice);

    const created = await prisma.invoicePenjualanKlien.create({
      data: {
        projectId: String(projectId),
        clientId: clientId || project.clientId || null,
        spkContractId: resolvedContractId,
        spkTermId: String(spkTermId),
        termLabel: termLabel || term?.label || null,
        tanggal: tanggalInvoice,
        noInvoice,
        dpNominal: num(dpNominal),
        rekeningBankId: rekeningBankId || null,
        tipeRekeningId: tipeRekeningId || null,
        jumlahTagihan: payment.jumlahTagihan,
        jumlahDibayar: payment.jumlahDibayar,
        sisaTagihan: payment.sisaTagihan,
        statusBayar: payment.statusBayar,
        approvalStatus: "PENDING",
        keterangan: keterangan || null,
      },
      include: includeKlien,
    });

    res.status(201).json({ message: "Invoice penjualan klien berhasil dibuat.", data: created });
  } catch (error) {
    console.error("Create invoice penjualan klien error:", error);
    if (error.code === "P2002") {
      return res.status(400).json({ error: "Nomor invoice sudah dipakai. Silakan simpan ulang." });
    }
    res.status(500).json({ error: "Gagal membuat invoice penjualan klien." });
  }
});

router.put("/invoice-penjualan/klien/:id", async (req, res) => {
  try {
    if (!hasRole(req, CREATOR_ROLES)) return denyRole(res, CREATOR_ROLES);

    const existing = await prisma.invoicePenjualanKlien.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice penjualan klien tidak ditemukan." });

    if (existing.postedToGl) {
      return res.status(400).json({ error: "Invoice sudah diposting ke GL dan tidak bisa diubah." });
    }

    const nextProjectId = req.body.projectId !== undefined ? req.body.projectId || null : existing.projectId;
    const nextTermId = req.body.spkTermId !== undefined ? req.body.spkTermId || null : existing.spkTermId;
    if (!nextProjectId || !nextTermId) {
      return res.status(400).json({ error: "Invoice klien wajib terkait SPK term." });
    }

    const term = await prisma.spkTerm.findFirst({
      where: {
        id: String(nextTermId),
        contract: { projectId: String(nextProjectId) },
      },
      include: { contract: { select: { id: true, type: true } } },
    });
    if (!term) return res.status(400).json({ error: "SPK term tidak valid untuk project ini." });

    const resolvedContractId =
      req.body.spkContractId !== undefined
        ? req.body.spkContractId || null
        : existing.spkContractId || term.contract?.id || null;

    if (resolvedContractId) {
      const contract = await prisma.spkContract.findFirst({
        where: { id: String(resolvedContractId), projectId: String(nextProjectId), type: "CLIENT" },
      });
      if (!contract) return res.status(400).json({ error: "SPK contract tidak valid untuk project ini." });
    }

    const paidAgg = await prisma.invoicePenjualanKlien.aggregate({
      where: {
        spkTermId: String(nextTermId),
        id: { not: existing.id },
        approvalStatus: { not: "REJECTED" },
      },
      _sum: { jumlahDibayar: true },
    });
    const remainingAmount = Math.max(0, num(term.amount) - num(paidAgg._sum?.jumlahDibayar));
    if (remainingAmount <= 0) {
      return res.status(400).json({ error: "Termin SPK ini sudah lunas (sisa tagihan Rp 0)." });
    }
    const payment = derivePayment(remainingAmount, req.body.jumlahDibayar !== undefined ? req.body.jumlahDibayar : existing.jumlahDibayar);

    const data = {
      projectId: req.body.projectId !== undefined ? req.body.projectId || null : undefined,
      clientId: req.body.clientId !== undefined ? req.body.clientId || null : undefined,
      spkContractId: req.body.spkContractId !== undefined ? req.body.spkContractId || null : undefined,
      spkTermId: req.body.spkTermId !== undefined ? req.body.spkTermId || null : undefined,
      termLabel: req.body.termLabel !== undefined ? req.body.termLabel || null : term?.label,
      tanggal: req.body.tanggal ? parseDate(req.body.tanggal) : undefined,
      dpNominal: req.body.dpNominal !== undefined ? num(req.body.dpNominal) : undefined,
      rekeningBankId: req.body.rekeningBankId !== undefined ? req.body.rekeningBankId || null : undefined,
      tipeRekeningId: req.body.tipeRekeningId !== undefined ? req.body.tipeRekeningId || null : undefined,
      keterangan: req.body.keterangan !== undefined ? req.body.keterangan : undefined,
      jumlahTagihan: payment.jumlahTagihan,
      jumlahDibayar: payment.jumlahDibayar,
      sisaTagihan: payment.sisaTagihan,
      statusBayar: payment.statusBayar,
    };

    const criticalChanged =
      num(payment.jumlahTagihan) !== num(existing.jumlahTagihan) ||
      (req.body.projectId !== undefined && String(req.body.projectId || "") !== String(existing.projectId || "")) ||
      (req.body.spkTermId !== undefined && String(req.body.spkTermId || "") !== String(existing.spkTermId || ""));

    if (criticalChanged && ["APPROVED_FINANCE", "APPROVED"].includes(existing.approvalStatus)) {
      data.approvalStatus = "PENDING";
      data.verifiedById = null;
      data.verifiedAt = null;
      data.approvedById = null;
      data.approvedAt = null;
    }

    const updated = await prisma.invoicePenjualanKlien.update({
      where: { id: req.params.id },
      data,
      include: includeKlien,
    });

    res.json({ message: "Invoice penjualan klien berhasil diupdate.", data: updated });
  } catch (error) {
    console.error("Update invoice penjualan klien error:", error);
    if (error.code === "P2002") {
      return res.status(400).json({ error: "Nomor invoice sudah dipakai." });
    }
    res.status(500).json({ error: "Gagal mengupdate invoice penjualan klien." });
  }
});

router.put("/invoice-penjualan/klien/:id/approve-finance", async (req, res) => {
  try {
    if (!hasRole(req, FINANCE_VERIFY_ROLES)) return denyRole(res, FINANCE_VERIFY_ROLES);

    const existing = await prisma.invoicePenjualanKlien.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });

    if (existing.approvalStatus !== "PENDING") {
      return res.status(400).json({ error: "Hanya invoice berstatus PENDING yang bisa diverifikasi Finance." });
    }

    const updated = await prisma.invoicePenjualanKlien.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: "APPROVED_FINANCE",
        verifiedById: getUserId(req),
        verifiedAt: new Date(),
      },
      include: includeKlien,
    });

    res.json({ message: "Invoice penjualan klien disetujui Finance.", data: updated });
  } catch (error) {
    console.error("Approve finance invoice penjualan klien error:", error);
    res.status(500).json({ error: "Gagal approve finance invoice penjualan klien." });
  }
});

router.put("/invoice-penjualan/klien/:id/approve", async (req, res) => {
  try {
    if (!hasRole(req, FINAL_APPROVE_ROLES)) return denyRole(res, FINAL_APPROVE_ROLES);

    const existing = await prisma.invoicePenjualanKlien.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });

    if (existing.approvalStatus !== "APPROVED_FINANCE") {
      return res.status(400).json({ error: "Invoice harus melalui APPROVED_FINANCE sebelum APPROVED." });
    }

    const updated = await prisma.invoicePenjualanKlien.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: "APPROVED",
        approvedById: getUserId(req),
        approvedAt: new Date(),
      },
      include: includeKlien,
    });

    res.json({ message: "Invoice penjualan klien disetujui final.", data: updated });
  } catch (error) {
    console.error("Approve final invoice penjualan klien error:", error);
    res.status(500).json({ error: "Gagal approve final invoice penjualan klien." });
  }
});

router.put("/invoice-penjualan/klien/:id/reject", async (req, res) => {
  try {
    if (!hasRole(req, FINAL_APPROVE_ROLES)) return denyRole(res, FINAL_APPROVE_ROLES);

    const existing = await prisma.invoicePenjualanKlien.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });
    if (existing.postedToGl) return res.status(400).json({ error: "Invoice sudah diposting ke GL dan tidak bisa ditolak." });

    const updated = await prisma.invoicePenjualanKlien.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: "REJECTED",
        keterangan: buildRejectNote(existing.keterangan, req.body?.reason),
      },
      include: includeKlien,
    });

    res.json({ message: "Invoice penjualan klien ditolak.", data: updated });
  } catch (error) {
    console.error("Reject invoice penjualan klien error:", error);
    res.status(500).json({ error: "Gagal reject invoice penjualan klien." });
  }
});

router.post("/invoice-penjualan/klien/:id/post-gl", async (req, res) => {
  try {
    if (!hasRole(req, FINANCE_VERIFY_ROLES)) return denyRole(res, FINANCE_VERIFY_ROLES);

    const existing = await prisma.invoicePenjualanKlien.findUnique({
      where: { id: req.params.id },
      include: includeKlien,
    });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });
    if (existing.approvalStatus !== "APPROVED") {
      return res.status(400).json({ error: "Invoice harus APPROVED sebelum diposting ke GL." });
    }
    if (existing.postedToGl) return res.status(400).json({ error: "Invoice sudah diposting ke GL." });

    const nominal = num(req.body.nominal, existing.jumlahTagihan);
    const transaksi = await postToGl({
      req,
      tanggal: req.body.tanggal || new Date(),
      tipeAkun: req.body.tipeAkun || (req.body.rekeningBankId || existing.rekeningBankId ? "BANK" : "KAS"),
      rekeningBankId: req.body.rekeningBankId || existing.rekeningBankId || null,
      tipeRekeningId: req.body.tipeRekeningId || existing.tipeRekeningId || null,
      jenis: "MASUK",
      nominal,
      noReferensi: existing.noInvoice,
      pihak: existing.client?.name || existing.project?.client?.name || existing.project?.name || "Klien",
      keterangan: req.body.keterangan || existing.keterangan || `Posting invoice klien ${existing.noInvoice}`,
      projectId: existing.projectId,
    });

    const payment = derivePayment(existing.jumlahTagihan, Math.max(num(existing.jumlahDibayar), nominal));
    const updated = await prisma.invoicePenjualanKlien.update({
      where: { id: req.params.id },
      data: {
        postedToGl: true,
        postedAt: new Date(),
        postedById: getUserId(req),
        glTransaksiId: transaksi?.id || null,
        jumlahDibayar: payment.jumlahDibayar,
        sisaTagihan: payment.sisaTagihan,
        statusBayar: payment.statusBayar,
      },
      include: includeKlien,
    });

    res.json({ message: "Invoice penjualan klien berhasil diposting ke GL.", data: updated, transaksi });
  } catch (error) {
    console.error("Post GL invoice penjualan klien error:", error);
    res.status(500).json({ error: error.message || "Gagal posting invoice penjualan klien ke GL." });
  }
});

// ============================================================
// INVOICE OPERASIONAL
// ============================================================
router.get("/invoice-operasional", async (req, res) => {
  try {
    const { projectId } = req.query;
    let where;
    if (isProjectLainLainValue(projectId)) where = { projectId: null };
    else if (projectId) where = { projectId: String(projectId) };
    const rows = await prisma.invoiceOperasional.findMany({
      where,
      include: includeOperasional,
      orderBy: { createdAt: "desc" },
    });

    res.json(rows.map((r) => ({ ...r, approvalStatus: normalizeApprovalStatus(r) })));
  } catch (error) {
    console.error("List invoice operasional error:", error);
    res.status(500).json({ error: "Gagal mengambil invoice operasional." });
  }
});

router.get("/invoice-operasional/:id", async (req, res) => {
  try {
    const row = await prisma.invoiceOperasional.findUnique({
      where: { id: req.params.id },
      include: includeOperasional,
    });
    if (!row) return res.status(404).json({ error: "Invoice operasional tidak ditemukan." });
    res.json({ ...row, approvalStatus: normalizeApprovalStatus(row) });
  } catch (error) {
    console.error("Detail invoice operasional error:", error);
    res.status(500).json({ error: "Gagal mengambil detail invoice operasional." });
  }
});

router.get("/invoice-operasional/:id/print-pdf", async (req, res) => {
  try {
    const row = await prisma.invoiceOperasional.findUnique({
      where: { id: req.params.id },
      include: includeOperasional,
    });
    if (!row) return res.status(404).json({ error: "Invoice operasional tidak ditemukan." });

    const projectLabel = projectDisplayName(row);

    let requesterName =
      row.pengaju?.name ||
      row.createdBy?.name ||
      row.namaPengajuan ||
      null;

    if (!requesterName) {
      const createLog = await prisma.activityLog
        .findFirst({
          where: { entityId: row.id, action: "CREATE" },
          orderBy: { createdAt: "asc" },
          select: { actorName: true, actor: { select: { name: true } } },
        })
        .catch(() => null);
      requesterName =
        createLog?.actorName ||
        createLog?.actor?.name ||
        row.postedBy?.name ||
        row.verifiedBy?.name ||
        row.approvedBy?.name ||
        projectLabel ||
        "Operasional";
    }

    return streamInvoicePdf(res, {
      filename: `invoice-operasional-${row.noInvoice}`,
      title: "INVOICE OPERASIONAL",
      subtitle: projectLabel || "Project",
      noInvoice: row.noInvoice,
      tanggal: row.tanggal,
      projectName: projectLabel,
      pihakName: requesterName,
      statusApproval: normalizeApprovalStatus(row),
      statusBayar: row.statusBayar,
      rekeningLabel: row.rekeningBank ? `${row.rekeningBank.namaRekening} - ${row.rekeningBank.nomorRekening}` : "-",
      tipeRekeningLabel: row.tipeRekening ? row.tipeRekening.namaTipe : "-",
      jumlahTagihan: row.jumlahTagihan,
      jumlahDibayar: row.jumlahDibayar,
      sisaTagihan: row.sisaTagihan,
      keterangan: row.keterangan || row.jenisBiaya,
    });
  } catch (error) {
    console.error("Print PDF invoice operasional error:", error);
    return res.status(500).json({ error: "Gagal mencetak PDF invoice operasional." });
  }
});

router.post("/invoice-operasional", async (req, res) => {
  try {
    if (!hasRole(req, CREATOR_ROLES)) return denyRole(res, CREATOR_ROLES);

    const {
      projectId,
      tanggal,
      jenisBiaya,
      jenisKas,
      dpNominal,
      jumlahDibayar,
      rekeningBankId,
      tipeRekeningId,
      keterangan,
    } = req.body;

    if (!projectId || !jenisBiaya) {
      return res.status(400).json({ error: "projectId dan jenisBiaya wajib diisi." });
    }

    const project = await prisma.project.findUnique({ where: { id: String(projectId) } });
    if (!project) return res.status(404).json({ error: "Project tidak ditemukan." });

    const tanggalInvoice = parseDate(tanggal);
    const nilaiDibayar = Math.max(0, num(jumlahDibayar));
    const payment = derivePayment(nilaiDibayar, nilaiDibayar);
    const noInvoice = await buildNoInvoice("OPERASIONAL", tanggalInvoice);

    const created = await prisma.invoiceOperasional.create({
      data: {
        projectId: String(projectId),
        tanggal: tanggalInvoice,
        noInvoice,
        jenisBiaya: String(jenisBiaya).trim(),
        jenisKas: String(jenisKas || "KELUAR").toUpperCase() === "MASUK" ? "MASUK" : "KELUAR",
        dpNominal: num(dpNominal),
        rekeningBankId: rekeningBankId || null,
        tipeRekeningId: tipeRekeningId || null,
        jumlahTagihan: payment.jumlahTagihan,
        jumlahDibayar: payment.jumlahDibayar,
        sisaTagihan: payment.sisaTagihan,
        statusBayar: payment.statusBayar,
        approvalStatus: "PENDING",
        sumber: "MANUAL",
        pengajuId: getUserId(req),
        createdById: getUserId(req),
        keterangan: keterangan || null,
      },
      include: includeOperasional,
    });

    res.status(201).json({ message: "Invoice operasional berhasil dibuat.", data: created });
  } catch (error) {
    console.error("Create invoice operasional error:", error);
    if (error.code === "P2002") {
      return res.status(400).json({ error: "Nomor invoice sudah dipakai. Silakan simpan ulang." });
    }
    res.status(500).json({ error: "Gagal membuat invoice operasional." });
  }
});

router.put("/invoice-operasional/:id", async (req, res) => {
  try {
    if (!hasRole(req, CREATOR_ROLES)) return denyRole(res, CREATOR_ROLES);

    const existing = await prisma.invoiceOperasional.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice operasional tidak ditemukan." });

    if (existing.postedToGl) {
      return res.status(400).json({ error: "Invoice sudah diposting ke GL dan tidak bisa diubah." });
    }

    // ------------------------------------------------------------
    // Baris PENGJUAN TAGIHAN: Finance hanya melengkapi data
    // pelengkap. Nominal, project, jenis biaya, dan nomor invoice
    // tidak boleh diubah (hanya boleh diedit Pelaksana saat Ditolak).
    // ------------------------------------------------------------
    if (existing.sumber === "PENGAJUAN_TAGIHAN") {
      if (existing.approvalStatus !== "PENDING") {
        return res.status(400).json({
          error: "Pengajuan tagihan hanya bisa dilengkapi saat status Menunggu Finance.",
        });
      }

      const tanggal = req.body.tanggal ? parseDate(req.body.tanggal) : existing.tanggal;
      const jenisKas =
        req.body.jenisKas !== undefined
          ? String(req.body.jenisKas || "").toUpperCase() === "MASUK"
            ? "MASUK"
            : "KELUAR"
          : existing.jenisKas;
      const rekeningBankId =
        req.body.rekeningBankId !== undefined
          ? req.body.rekeningBankId || null
          : existing.rekeningBankId;
      const tipeRekeningId =
        req.body.tipeRekeningId !== undefined
          ? req.body.tipeRekeningId || null
          : existing.tipeRekeningId;
      const keterangan =
        req.body.keterangan !== undefined ? req.body.keterangan || null : existing.keterangan;

      // "Clear" = tanggal, jenis kas, rekening bank, tipe rekening terisi
      const isClear = Boolean(tanggal && jenisKas && rekeningBankId && tipeRekeningId);

      const updated = await prisma.invoiceOperasional.update({
        where: { id: existing.id },
        data: {
          tanggal,
          jenisKas,
          rekeningBankId,
          tipeRekeningId,
          keterangan,
          financeClearedAt: isClear ? existing.financeClearedAt || new Date() : null,
        },
        include: includeOperasional,
      });

      return res.json({ message: "Data invoice operasional berhasil dilengkapi.", data: updated });
    }

    const nilaiDibayar = Math.max(
      0,
      num(req.body.jumlahDibayar !== undefined ? req.body.jumlahDibayar : existing.jumlahDibayar)
    );
    const payment = derivePayment(nilaiDibayar, nilaiDibayar);

    const data = {
      projectId: req.body.projectId !== undefined ? req.body.projectId || null : undefined,
      tanggal: req.body.tanggal ? parseDate(req.body.tanggal) : undefined,
      jenisBiaya: req.body.jenisBiaya !== undefined ? String(req.body.jenisBiaya || "").trim() : undefined,
      jenisKas:
        req.body.jenisKas !== undefined
          ? String(req.body.jenisKas || "").toUpperCase() === "MASUK"
            ? "MASUK"
            : "KELUAR"
          : undefined,
      dpNominal: req.body.dpNominal !== undefined ? num(req.body.dpNominal) : undefined,
      rekeningBankId: req.body.rekeningBankId !== undefined ? req.body.rekeningBankId || null : undefined,
      tipeRekeningId: req.body.tipeRekeningId !== undefined ? req.body.tipeRekeningId || null : undefined,
      keterangan: req.body.keterangan !== undefined ? req.body.keterangan : undefined,
      jumlahTagihan: payment.jumlahTagihan,
      jumlahDibayar: payment.jumlahDibayar,
      sisaTagihan: payment.sisaTagihan,
      statusBayar: payment.statusBayar,
    };

    const criticalChanged =
      num(payment.jumlahDibayar) !== num(existing.jumlahDibayar) ||
      (req.body.projectId !== undefined && String(req.body.projectId || "") !== String(existing.projectId || "")) ||
      (req.body.jenisKas !== undefined && String(req.body.jenisKas || "").toUpperCase() !== String(existing.jenisKas || ""));

    if (criticalChanged && ["APPROVED_FINANCE", "APPROVED"].includes(existing.approvalStatus)) {
      data.approvalStatus = "PENDING";
      data.verifiedById = null;
      data.verifiedAt = null;
      data.approvedById = null;
      data.approvedAt = null;
    }

    const updated = await prisma.invoiceOperasional.update({
      where: { id: req.params.id },
      data,
      include: includeOperasional,
    });

    res.json({ message: "Invoice operasional berhasil diupdate.", data: updated });
  } catch (error) {
    console.error("Update invoice operasional error:", error);
    if (error.code === "P2002") {
      return res.status(400).json({ error: "Nomor invoice sudah dipakai." });
    }
    res.status(500).json({ error: "Gagal mengupdate invoice operasional." });
  }
});

router.put("/invoice-operasional/:id/approve-finance", async (req, res) => {
  try {
    if (!hasRole(req, FINANCE_VERIFY_ROLES)) return denyRole(res, FINANCE_VERIFY_ROLES);

    const existing = await prisma.invoiceOperasional.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });

    if (existing.approvalStatus !== "PENDING") {
      return res.status(400).json({ error: "Hanya invoice berstatus PENDING yang bisa diverifikasi Finance." });
    }

    if (existing.sumber === "PENGAJUAN_TAGIHAN" && !existing.financeClearedAt) {
      return res.status(400).json({
        error:
          "Data invoice operasional belum lengkap. Lengkapi tanggal, jenis kas, rekening bank, dan tipe rekening terlebih dahulu.",
      });
    }

    const updated = await prisma.invoiceOperasional.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: "APPROVED_FINANCE",
        verifiedById: getUserId(req),
        verifiedAt: new Date(),
      },
      include: includeOperasional,
    });

    res.json({ message: "Invoice operasional disetujui Finance.", data: updated });
  } catch (error) {
    console.error("Approve finance invoice operasional error:", error);
    res.status(500).json({ error: "Gagal approve finance invoice operasional." });
  }
});

router.put("/invoice-operasional/:id/approve", async (req, res) => {
  try {
    if (!hasRole(req, FINAL_APPROVE_ROLES)) return denyRole(res, FINAL_APPROVE_ROLES);

    const existing = await prisma.invoiceOperasional.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });

    if (existing.approvalStatus !== "APPROVED_FINANCE") {
      return res.status(400).json({ error: "Invoice harus melalui APPROVED_FINANCE sebelum APPROVED." });
    }

    const updated = await prisma.invoiceOperasional.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: "APPROVED",
        approvedById: getUserId(req),
        approvedAt: new Date(),
      },
      include: includeOperasional,
    });

    res.json({ message: "Invoice operasional disetujui final.", data: updated });
  } catch (error) {
    console.error("Approve final invoice operasional error:", error);
    res.status(500).json({ error: "Gagal approve final invoice operasional." });
  }
});

router.put("/invoice-operasional/:id/reject", async (req, res) => {
  try {
    if (!hasRole(req, FINAL_APPROVE_ROLES)) return denyRole(res, FINAL_APPROVE_ROLES);

    const existing = await prisma.invoiceOperasional.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });
    if (existing.postedToGl) return res.status(400).json({ error: "Invoice sudah diposting ke GL dan tidak bisa ditolak." });

    if (existing.sumber === "PENGAJUAN_TAGIHAN") {
      const reason = String(req.body?.reason || "").trim();
      if (!reason) {
        return res.status(400).json({ error: "Alasan penolakan wajib diisi." });
      }

      const updated = await prisma.invoiceOperasional.update({
        where: { id: req.params.id },
        data: {
          approvalStatus: "REJECTED",
          rejectReason: reason,
          rejectedById: getUserId(req),
          rejectedAt: new Date(),
        },
        include: includeOperasional,
      });

      return res.json({ message: "Pengajuan tagihan ditolak.", data: updated });
    }

    const updated = await prisma.invoiceOperasional.update({
      where: { id: req.params.id },
      data: {
        approvalStatus: "REJECTED",
        keterangan: buildRejectNote(existing.keterangan, req.body?.reason),
      },
      include: includeOperasional,
    });

    res.json({ message: "Invoice operasional ditolak.", data: updated });
  } catch (error) {
    console.error("Reject invoice operasional error:", error);
    res.status(500).json({ error: "Gagal reject invoice operasional." });
  }
});

router.post("/invoice-operasional/:id/post-gl", async (req, res) => {
  try {
    if (!hasRole(req, FINANCE_VERIFY_ROLES)) return denyRole(res, FINANCE_VERIFY_ROLES);

    const existing = await prisma.invoiceOperasional.findUnique({
      where: { id: req.params.id },
      include: includeOperasional,
    });
    if (!existing) return res.status(404).json({ error: "Invoice tidak ditemukan." });
    if (existing.approvalStatus !== "APPROVED") {
      return res.status(400).json({ error: "Invoice harus APPROVED sebelum diposting ke GL." });
    }
    if (existing.postedToGl) return res.status(400).json({ error: "Invoice sudah diposting ke GL." });

    const isPengajuanTagihan = existing.sumber === "PENGAJUAN_TAGIHAN";

    let nominal;
    if (isPengajuanTagihan) {
      const requested = req.body.nominal !== undefined ? num(req.body.nominal) : null;
      if (requested !== null && Math.abs(requested - num(existing.jumlahTagihan)) > 0.01) {
        return res.status(400).json({
          error: "Pengajuan tagihan harus dibayar penuh sesuai nominal pengajuan.",
        });
      }
      nominal = num(existing.jumlahTagihan);
    } else {
      nominal = num(req.body.nominal, existing.jumlahDibayar || existing.jumlahTagihan);
    }
    const jenis = existing.jenisKas === "MASUK" ? "MASUK" : "KELUAR";

    const keterangan = isPengajuanTagihan
      ? `Pengajuan Tagihan - ${existing.labelNama || existing.jenisBiaya || "-"} - ${existing.namaPengajuan || existing.noInvoice}${
          req.body.keterangan ? ` - ${req.body.keterangan}` : ""
        }`
      : req.body.keterangan ||
        existing.keterangan ||
        `Posting invoice operasional ${existing.noInvoice} (${existing.jenisBiaya})`;

    const projectLabel = projectDisplayName(existing);

    const transaksi = await postToGl({
      req,
      tanggal: req.body.tanggal || new Date(),
      tipeAkun: req.body.tipeAkun || (req.body.rekeningBankId || existing.rekeningBankId ? "BANK" : "KAS"),
      rekeningBankId: req.body.rekeningBankId || existing.rekeningBankId || null,
      tipeRekeningId: req.body.tipeRekeningId || existing.tipeRekeningId || null,
      jenis,
      nominal,
      noReferensi: existing.noInvoice,
      pihak: isPengajuanTagihan
        ? existing.projectNamaManual
          ? projectLabel
          : existing.namaPengajuan || existing.project?.name || "Project"
        : projectLabel || "Project",
      keterangan,
      projectId: existing.projectId,
      sumberTransaksi: isPengajuanTagihan ? "PENGAJUAN_TAGIHAN" : "SISTEM",
    });

    const payment = derivePayment(existing.jumlahTagihan, Math.max(num(existing.jumlahDibayar), nominal));
    const updated = await prisma.invoiceOperasional.update({
      where: { id: req.params.id },
      data: {
        postedToGl: true,
        postedAt: new Date(),
        postedById: getUserId(req),
        glTransaksiId: transaksi?.id || null,
        jumlahDibayar: payment.jumlahDibayar,
        sisaTagihan: payment.sisaTagihan,
        statusBayar: payment.statusBayar,
      },
      include: includeOperasional,
    });

    res.json({ message: "Invoice operasional berhasil diposting ke GL.", data: updated, transaksi });
  } catch (error) {
    console.error("Post GL invoice operasional error:", error);
    res.status(500).json({ error: error.message || "Gagal posting invoice operasional ke GL." });
  }
});

module.exports = router;
