"use strict";

/**
 * PENGJUAN TAGIHAN (Pelaksana)
 * ------------------------------------------------------------------
 * Pengajuan tagihan di luar kontrak SPK Subcon. Data disimpan pada
 * tabel InvoiceOperasional dengan penanda sumber = PENGAJUAN_TAGIHAN,
 * sehingga otomatis mengikuti alur Finance yang sudah ada:
 *
 *   PENDING (Menunggu Finance) -> APPROVED_FINANCE (Menunggu Owner)
 *   -> APPROVED (Selesai) / REJECTED (Ditolak)
 *
 * Approval tetap di 2 halaman existing:
 *   - Pembayaran Finance  (approve/reject tingkat 1)
 *   - Permintaan Bayar    (approve/reject tingkat 2)
 */

const express = require("express");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const router = express.Router();
const prisma = require("../../lib/prisma");
const { verifyToken } = require("../../middleware/auth");
const {
  PROJECT_LAIN_LAIN_VALUE,
  MAX_PROJECT_NAMA_MANUAL,
  isProjectLainLainValue,
} = require("../../lib/projectLainLain");

const PENGAJUAN_ROLES = ["PELAKSANA", "OWNER", "ADMIN"];
const MAX_BUKTI_GAMBAR = 15;

const DEFAULT_LABELS = [
  "Transportasi",
  "Bensin",
  "Akomodasi",
  "Makan Lembur",
  "Biaya Jasa Borongan Sipil",
  "Biaya Jasa Borongan Interior",
  "Biaya Jasa Borongan MEP",
  "Biaya Jasa Borongan Kaca dan Aluminium",
  "Biaya Jasa Borongan Besi",
  "Biaya Jasa Borongan Pembersihan",
];

// ============================================================
// UPLOAD BUKTI (invoice + gambar)
// ============================================================
const UPLOAD_SUBDIR = "pengajuan-tagihan";
const UPLOAD_DIR = path.join("./public/uploads", UPLOAD_SUBDIR);

const storage = multer.diskStorage({
  destination(req, file, cb) {
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    }
    cb(null, UPLOAD_DIR);
  },
  filename(req, file, cb) {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname || "").toLowerCase();
    cb(null, `pengajuan-${uniqueSuffix}${ext}`);
  },
});

const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const ALLOWED_INVOICE_MIME = new Set([...ALLOWED_IMAGE_MIME, "application/pdf"]);

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: MAX_BUKTI_GAMBAR + 1 },
  fileFilter(req, file, cb) {
    if (file.fieldname === "buktiInvoice") {
      if (!ALLOWED_INVOICE_MIME.has(file.mimetype)) {
        return cb(new Error("Bukti invoice harus berupa PDF/JPG/PNG."));
      }
      return cb(null, true);
    }
    if (file.fieldname === "buktiGambar") {
      if (!ALLOWED_IMAGE_MIME.has(file.mimetype)) {
        return cb(new Error("Bukti gambar harus berupa gambar JPG/PNG/WEBP."));
      }
      return cb(null, true);
    }
    return cb(new Error("Field upload tidak dikenal."));
  },
});

const uploadFields = upload.fields([
  { name: "buktiInvoice", maxCount: 1 },
  { name: "buktiGambar", maxCount: MAX_BUKTI_GAMBAR },
]);

// ============================================================
// HELPERS
// ============================================================
function getUserId(req) {
  return req.user?.userId || req.user?.id || null;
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

async function resolveValidUserId(req) {
  const id = getUserId(req);
  if (!id) return null;
  const user = await prisma.user
    .findUnique({ where: { id }, select: { id: true } })
    .catch(() => null);
  return user ? user.id : null;
}

function fileUrlFromMulter(file) {
  return `/uploads/${UPLOAD_SUBDIR}/${file.filename}`;
}

function parseBuktiGambar(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((v) => typeof v === "string" && v);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.filter((v) => typeof v === "string" && v);
    } catch {
      return [];
    }
  }
  return [];
}

function deleteUploadedFiles(urls) {
  for (const url of urls || []) {
    if (!url || typeof url !== "string") continue;
    if (!url.startsWith(`/uploads/${UPLOAD_SUBDIR}/`)) continue;
    const filePath = path.join("./public", url);
    fs.unlink(filePath, (err) => {
      if (err && err.code !== "ENOENT") {
        console.error("Gagal hapus file pengajuan tagihan:", filePath, err.message);
      }
    });
  }
}

async function buildNoInvoiceOperasional(tanggal) {
  const base = parseDate(tanggal);
  const year = base.getFullYear();
  const month = String(base.getMonth() + 1).padStart(2, "0");
  const start = new Date(year, 0, 1, 0, 0, 0, 0);
  const end = new Date(year + 1, 0, 1, 0, 0, 0, 0);

  const yearlyCount = await prisma.invoiceOperasional.count({
    where: { tanggal: { gte: start, lt: end } },
  });

  let seq = Math.max(1, yearlyCount + 1);
  for (let i = 0; i < 2000; i += 1) {
    const candidate = `PBY/${month}/${year}/${String(seq).padStart(3, "0")}`;
    const exists = await prisma.invoiceOperasional.findFirst({
      where: { noInvoice: candidate },
      select: { id: true },
    });
    if (!exists) return candidate;
    seq += 1;
  }

  throw new Error("Gagal membuat nomor invoice otomatis. Coba ulangi.");
}

async function ensureDefaultLabels() {
  for (let i = 0; i < DEFAULT_LABELS.length; i += 1) {
    const nama = DEFAULT_LABELS[i];
    const exists = await prisma.labelTagihan.findFirst({
      where: { nama: { equals: nama, mode: "insensitive" } },
      select: { id: true },
    });
    if (!exists) {
      await prisma.labelTagihan.create({
        data: { nama, isDefault: true, urutan: i + 1 },
      });
    }
  }
}

async function resolveLabel(labelId, labelNama) {
  let label = null;
  if (labelId) {
    label = await prisma.labelTagihan.findUnique({ where: { id: String(labelId) } });
  }
  const nama = String(labelNama || "").trim();
  if (!label && nama) {
    label = await prisma.labelTagihan.findFirst({
      where: { nama: { equals: nama, mode: "insensitive" } },
    });
    if (!label) {
      label = await prisma.labelTagihan.create({
        data: { nama, isDefault: false, urutan: 0 },
      });
    }
  }
  return label;
}

/**
 * Normalisasi pilihan project pada pengajuan tagihan.
 * - Project biasa: { projectId: "<id>", projectNamaManual: null }
 * - Project Lain-Lain: { projectId: null, projectNamaManual: "<nama>" }
 */
function parseProjectSelection(projectIdRaw, projectNamaRaw) {
  const projectId = String(projectIdRaw || "").trim();
  const projectNamaManual = String(projectNamaRaw || "").trim();

  if (isProjectLainLainValue(projectId) || (!projectId && projectNamaManual)) {
    if (!projectNamaManual) {
      return { error: "Nama project lain-lain wajib diisi." };
    }
    if (projectNamaManual.length > MAX_PROJECT_NAMA_MANUAL) {
      return {
        error: `Nama project lain-lain maksimal ${MAX_PROJECT_NAMA_MANUAL} karakter.`,
      };
    }
    return { projectId: null, projectNamaManual };
  }

  if (!projectId) return { error: "Project wajib dipilih." };
  return { projectId, projectNamaManual: null };
}

const includePengajuan = {
  project: { select: { id: true, name: true, client: { select: { id: true, name: true } } } },
  labelTagihan: { select: { id: true, nama: true, isDefault: true, urutan: true } },
  pengaju: { select: { id: true, name: true, role: true } },
  createdBy: { select: { id: true, name: true, role: true } },
  verifiedBy: { select: { id: true, name: true, role: true } },
  approvedBy: { select: { id: true, name: true, role: true } },
  rejectedBy: { select: { id: true, name: true, role: true } },
  postedBy: { select: { id: true, name: true, role: true } },
  rekeningBank: { select: { id: true, namaRekening: true, nomorRekening: true, namaBank: true, tipeRekeningId: true } },
  tipeRekening: { select: { id: true, namaTipe: true } },
  glTransaksi: true,
};

router.use(verifyToken);

// ============================================================
// LABEL MASTER
// ============================================================
router.get("/pengajuan-tagihan/labels", async (req, res) => {
  try {
    await ensureDefaultLabels();
    const labels = await prisma.labelTagihan.findMany({
      orderBy: [{ isDefault: "desc" }, { urutan: "asc" }, { nama: "asc" }],
    });
    res.json(labels);
  } catch (error) {
    console.error("List label pengajuan tagihan error:", error);
    res.status(500).json({ error: "Gagal mengambil daftar label." });
  }
});

router.post("/pengajuan-tagihan/labels", async (req, res) => {
  try {
    if (!hasRole(req, PENGAJUAN_ROLES)) return denyRole(res, PENGAJUAN_ROLES);

    const nama = String(req.body?.nama || "").trim();
    if (!nama) return res.status(400).json({ error: "Nama label wajib diisi." });
    if (nama.length > 60) return res.status(400).json({ error: "Nama label maksimal 60 karakter." });

    const existing = await prisma.labelTagihan.findFirst({
      where: { nama: { equals: nama, mode: "insensitive" } },
    });
    if (existing) {
      return res.json({ message: "Label sudah tersedia.", data: existing });
    }

    const created = await prisma.labelTagihan.create({
      data: { nama, isDefault: false, urutan: 0 },
    });
    res.status(201).json({ message: "Label berhasil ditambahkan.", data: created });
  } catch (error) {
    console.error("Create label pengajuan tagihan error:", error);
    res.status(500).json({ error: "Gagal menambahkan label." });
  }
});

router.delete("/pengajuan-tagihan/labels/:id", async (req, res) => {
  try {
    if (!hasRole(req, PENGAJUAN_ROLES)) return denyRole(res, PENGAJUAN_ROLES);

    const label = await prisma.labelTagihan.findUnique({ where: { id: req.params.id } });
    if (!label) return res.status(404).json({ error: "Label tidak ditemukan." });
    if (label.isDefault) {
      return res.status(400).json({ error: "Label default tidak bisa dihapus." });
    }

    await prisma.labelTagihan.delete({ where: { id: label.id } });
    res.json({ message: "Label berhasil dihapus." });
  } catch (error) {
    console.error("Delete label pengajuan tagihan error:", error);
    res.status(500).json({ error: "Gagal menghapus label." });
  }
});

// ============================================================
// LIST & DETAIL PENGAJUAN TAGIHAN
// ============================================================
router.get("/pengajuan-tagihan", async (req, res) => {
  try {
    const { projectId, status, mine, search } = req.query;
    const where = { sumber: "PENGAJUAN_TAGIHAN" };

    if (projectId) {
      where.projectId = isProjectLainLainValue(projectId) ? null : String(projectId);
    }
    if (status) where.approvalStatus = String(status).toUpperCase();
    if (mine === "1" || mine === "true") {
      const uid = getUserId(req);
      where.pengajuId = uid || "__none__";
    }
    if (search && String(search).trim()) {
      const q = String(search).trim();
      where.OR = [
        { namaPengajuan: { contains: q, mode: "insensitive" } },
        { labelNama: { contains: q, mode: "insensitive" } },
        { noInvoice: { contains: q, mode: "insensitive" } },
        { projectNamaManual: { contains: q, mode: "insensitive" } },
        { project: { name: { contains: q, mode: "insensitive" } } },
      ];
    }

    const rows = await prisma.invoiceOperasional.findMany({
      where,
      include: includePengajuan,
      orderBy: { createdAt: "desc" },
    });

    res.json(rows);
  } catch (error) {
    console.error("List pengajuan tagihan error:", error);
    res.status(500).json({ error: "Gagal mengambil data pengajuan tagihan." });
  }
});

const INBOX_SELECT = {
  id: true,
  noInvoice: true,
  namaPengajuan: true,
  labelNama: true,
  jumlahTagihan: true,
  projectId: true,
  projectNamaManual: true,
  project: { select: { id: true, name: true } },
  financeClearedAt: true,
  approvalStatus: true,
  createdAt: true,
};

// Inbox Finance: pengajuan PENDING (dipisah clear/belum clear di frontend)
router.get("/pengajuan-tagihan/inbox-finance", async (req, res) => {
  try {
    if (!hasRole(req, ["OWNER", "FINANCE", "ADMIN"])) {
      return denyRole(res, ["OWNER", "FINANCE", "ADMIN"]);
    }

    const rows = await prisma.invoiceOperasional.findMany({
      where: { sumber: "PENGAJUAN_TAGIHAN", approvalStatus: "PENDING" },
      select: INBOX_SELECT,
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    res.json(rows);
  } catch (error) {
    console.error("Inbox finance pengajuan tagihan error:", error);
    res.status(500).json({ error: "Gagal mengambil inbox finance pengajuan tagihan." });
  }
});

// Inbox Atasan: pengajuan APPROVED_FINANCE menunggu approval tingkat 2
router.get("/pengajuan-tagihan/inbox-atasan", async (req, res) => {
  try {
    if (!hasRole(req, ["OWNER", "ADMIN"])) {
      return denyRole(res, ["OWNER", "ADMIN"]);
    }

    const rows = await prisma.invoiceOperasional.findMany({
      where: { sumber: "PENGAJUAN_TAGIHAN", approvalStatus: "APPROVED_FINANCE" },
      select: INBOX_SELECT,
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    res.json(rows);
  } catch (error) {
    console.error("Inbox atasan pengajuan tagihan error:", error);
    res.status(500).json({ error: "Gagal mengambil inbox atasan pengajuan tagihan." });
  }
});

router.get("/pengajuan-tagihan/:id", async (req, res) => {
  try {
    const row = await prisma.invoiceOperasional.findFirst({
      where: { id: req.params.id, sumber: "PENGAJUAN_TAGIHAN" },
      include: includePengajuan,
    });
    if (!row) return res.status(404).json({ error: "Pengajuan tagihan tidak ditemukan." });
    res.json(row);
  } catch (error) {
    console.error("Detail pengajuan tagihan error:", error);
    res.status(500).json({ error: "Gagal mengambil detail pengajuan tagihan." });
  }
});

// ============================================================
// CREATE PENGAJUAN TAGIHAN
// ============================================================
router.post("/pengajuan-tagihan", uploadFields, async (req, res) => {
  try {
    if (!hasRole(req, PENGAJUAN_ROLES)) return denyRole(res, PENGAJUAN_ROLES);

    const projectSelection = parseProjectSelection(
      req.body?.projectId,
      req.body?.projectNamaManual,
    );
    if (projectSelection.error) {
      return res.status(400).json({ error: projectSelection.error });
    }
    const { projectId, projectNamaManual } = projectSelection;
    const namaPengajuan = String(req.body?.namaPengajuan || "").trim();
    const labelIdInput = req.body?.labelTagihanId ? String(req.body.labelTagihanId) : null;
    const labelNamaInput = String(req.body?.labelNama || "").trim();
    const nominal = num(req.body?.nominal);
    const keterangan = String(req.body?.keterangan || "").trim();

    if (!namaPengajuan) return res.status(400).json({ error: "Nama pengajuan wajib diisi." });
    if (!labelIdInput && !labelNamaInput) {
      return res.status(400).json({ error: "Label wajib dipilih." });
    }
    if (nominal <= 0) return res.status(400).json({ error: "Nominal bayar harus lebih dari 0." });

    if (projectId) {
      const project = await prisma.project.findUnique({ where: { id: projectId } });
      if (!project) return res.status(404).json({ error: "Project tidak ditemukan." });
    }

    const label = await resolveLabel(labelIdInput, labelNamaInput);
    if (!label) return res.status(400).json({ error: "Label tidak valid." });

    const invoiceFiles = req.files?.buktiInvoice || [];
    const imageFiles = req.files?.buktiGambar || [];
    if (imageFiles.length > MAX_BUKTI_GAMBAR) {
      deleteUploadedFiles(imageFiles.map(fileUrlFromMulter));
      return res.status(400).json({ error: `Bukti gambar maksimal ${MAX_BUKTI_GAMBAR} file.` });
    }

    const buktiInvoiceUrl = invoiceFiles[0] ? fileUrlFromMulter(invoiceFiles[0]) : null;
    const buktiGambar = imageFiles.map(fileUrlFromMulter);

    const userId = await resolveValidUserId(req);
    const now = new Date();
    const noInvoice = await buildNoInvoiceOperasional(now);

    const created = await prisma.invoiceOperasional.create({
      data: {
        projectId,
        projectNamaManual,
        tanggal: now,
        noInvoice,
        jenisBiaya: label.nama,
        jenisKas: "KELUAR",
        jumlahTagihan: nominal,
        jumlahDibayar: 0,
        sisaTagihan: nominal,
        statusBayar: "UNPAID",
        approvalStatus: "PENDING",
        sumber: "PENGAJUAN_TAGIHAN",
        namaPengajuan,
        labelTagihanId: label.id,
        labelNama: label.nama,
        pengajuId: userId,
        createdById: userId,
        buktiInvoiceUrl,
        buktiGambar: buktiGambar.length ? buktiGambar : undefined,
        keterangan: keterangan || null,
        submittedAt: now,
      },
      include: includePengajuan,
    });

    res.status(201).json({ message: "Pengajuan tagihan berhasil dikirim.", data: created });
  } catch (error) {
    console.error("Create pengajuan tagihan error:", error);
    res.status(500).json({ error: error.message || "Gagal membuat pengajuan tagihan." });
  }
});

// ============================================================
// EDIT & KIRIM ULANG (hanya saat DITOLAK)
// ============================================================
router.put("/pengajuan-tagihan/:id", uploadFields, async (req, res) => {
  try {
    if (!hasRole(req, PENGAJUAN_ROLES)) return denyRole(res, PENGAJUAN_ROLES);

    const existing = await prisma.invoiceOperasional.findFirst({
      where: { id: req.params.id, sumber: "PENGAJUAN_TAGIHAN" },
    });
    if (!existing) return res.status(404).json({ error: "Pengajuan tagihan tidak ditemukan." });
    if (existing.approvalStatus !== "REJECTED") {
      return res.status(400).json({
        error: "Hanya pengajuan berstatus Ditolak yang bisa diedit dan dikirim ulang.",
      });
    }

    const hasProjectInput =
      req.body?.projectId !== undefined || req.body?.projectNamaManual !== undefined;
    let projectId = existing.projectId || null;
    let projectNamaManual = existing.projectNamaManual || null;
    if (hasProjectInput) {
      const rawProjectId =
        req.body?.projectId !== undefined
          ? req.body.projectId
          : existing.projectId || (existing.projectNamaManual ? PROJECT_LAIN_LAIN_VALUE : "");
      const rawProjectNama =
        req.body?.projectNamaManual !== undefined
          ? req.body.projectNamaManual
          : existing.projectNamaManual;
      const projectSelection = parseProjectSelection(rawProjectId, rawProjectNama);
      if (projectSelection.error) {
        return res.status(400).json({ error: projectSelection.error });
      }
      projectId = projectSelection.projectId;
      projectNamaManual = projectSelection.projectNamaManual;
    }
    const namaPengajuan = req.body?.namaPengajuan !== undefined
      ? String(req.body.namaPengajuan || "").trim()
      : existing.namaPengajuan;
    const nominal = req.body?.nominal !== undefined
      ? num(req.body.nominal)
      : num(existing.jumlahTagihan);
    const keterangan = req.body?.keterangan !== undefined
      ? String(req.body.keterangan || "").trim()
      : existing.keterangan;

    if (!namaPengajuan) return res.status(400).json({ error: "Nama pengajuan wajib diisi." });
    if (nominal <= 0) return res.status(400).json({ error: "Nominal bayar harus lebih dari 0." });

    if (projectId) {
      const project = await prisma.project.findUnique({ where: { id: projectId } });
      if (!project) return res.status(404).json({ error: "Project tidak ditemukan." });
    }

    let label = null;
    if (req.body?.labelTagihanId || req.body?.labelNama) {
      label = await resolveLabel(req.body?.labelTagihanId, req.body?.labelNama);
      if (!label) return res.status(400).json({ error: "Label tidak valid." });
    }

    const invoiceFiles = req.files?.buktiInvoice || [];
    const imageFiles = req.files?.buktiGambar || [];

    // Bukti gambar: gabungan yang dipertahankan (dikirim FE) + file baru
    const retainedImages = req.body?.buktiGambar !== undefined
      ? parseBuktiGambar(req.body.buktiGambar)
      : parseBuktiGambar(existing.buktiGambar);
    const newImageUrls = imageFiles.map(fileUrlFromMulter);
    const finalImages = [...retainedImages, ...newImageUrls].slice(0, MAX_BUKTI_GAMBAR);
    if (retainedImages.length + newImageUrls.length > MAX_BUKTI_GAMBAR) {
      deleteUploadedFiles(newImageUrls);
      return res.status(400).json({ error: `Bukti gambar maksimal ${MAX_BUKTI_GAMBAR} file.` });
    }

    // Hapus file gambar lama yang tidak dipertahankan
    const oldImages = parseBuktiGambar(existing.buktiGambar);
    const removedImages = oldImages.filter((url) => !retainedImages.includes(url));
    deleteUploadedFiles(removedImages);

    // Bukti invoice: file baru menggantikan yang lama
    let buktiInvoiceUrl = existing.buktiInvoiceUrl || null;
    if (invoiceFiles[0]) {
      if (existing.buktiInvoiceUrl) deleteUploadedFiles([existing.buktiInvoiceUrl]);
      buktiInvoiceUrl = fileUrlFromMulter(invoiceFiles[0]);
    } else if (req.body?.buktiInvoiceUrl !== undefined) {
      const keepUrl = String(req.body.buktiInvoiceUrl || "").trim();
      if (keepUrl && keepUrl !== existing.buktiInvoiceUrl) {
        // URL baru dari client tidak dikenal -> abaikan, pakai yang lama
        buktiInvoiceUrl = existing.buktiInvoiceUrl || null;
      } else if (!keepUrl) {
        if (existing.buktiInvoiceUrl) deleteUploadedFiles([existing.buktiInvoiceUrl]);
        buktiInvoiceUrl = null;
      }
    }

    const updated = await prisma.invoiceOperasional.update({
      where: { id: existing.id },
      data: {
        projectId,
        projectNamaManual,
        namaPengajuan,
        labelTagihanId: label ? label.id : existing.labelTagihanId,
        labelNama: label ? label.nama : existing.labelNama,
        jenisBiaya: label ? label.nama : existing.jenisBiaya,
        jumlahTagihan: nominal,
        jumlahDibayar: 0,
        sisaTagihan: nominal,
        statusBayar: "UNPAID",
        keterangan: keterangan || null,
        buktiInvoiceUrl,
        buktiGambar: finalImages.length ? finalImages : undefined,
        // Reset alur approval ke tahap awal (data pelengkap Finance dipertahankan)
        approvalStatus: "PENDING",
        verifiedById: null,
        verifiedAt: null,
        approvedById: null,
        approvedAt: null,
        rejectedById: null,
        rejectedAt: null,
        rejectReason: null,
        submittedAt: new Date(),
      },
      include: includePengajuan,
    });

    res.json({ message: "Pengajuan tagihan berhasil dikirim ulang.", data: updated });
  } catch (error) {
    console.error("Update pengajuan tagihan error:", error);
    res.status(500).json({ error: error.message || "Gagal mengirim ulang pengajuan tagihan." });
  }
});

// ============================================================
// HAPUS PERMANEN (hanya saat DITOLAK)
// ============================================================
router.delete("/pengajuan-tagihan/:id", async (req, res) => {
  try {
    if (!hasRole(req, PENGAJUAN_ROLES)) return denyRole(res, PENGAJUAN_ROLES);

    const existing = await prisma.invoiceOperasional.findFirst({
      where: { id: req.params.id, sumber: "PENGAJUAN_TAGIHAN" },
    });
    if (!existing) return res.status(404).json({ error: "Pengajuan tagihan tidak ditemukan." });
    if (existing.approvalStatus !== "REJECTED") {
      return res.status(400).json({
        error: "Hanya pengajuan berstatus Ditolak yang bisa dihapus permanen.",
      });
    }

    const files = [
      existing.buktiInvoiceUrl,
      ...parseBuktiGambar(existing.buktiGambar),
    ].filter(Boolean);

    await prisma.invoiceOperasional.delete({ where: { id: existing.id } });
    deleteUploadedFiles(files);

    res.json({ message: "Pengajuan tagihan berhasil dihapus permanen." });
  } catch (error) {
    console.error("Delete pengajuan tagihan error:", error);
    res.status(500).json({ error: "Gagal menghapus pengajuan tagihan." });
  }
});

module.exports = router;
