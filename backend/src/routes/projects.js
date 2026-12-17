"use strict";

const express = require("express");
const router = express.Router();
const prisma = require("../lib/prisma");
const { verifyToken, authorizeRoles } = require("../middleware/auth");
const {
  normalizeRequiredProjectWorkCategoryConfigs,
} = require("../services/bvCalculationService");
const {
  deleteProjectWithSurveys,
} = require("../services/projectDeletionService");
const { duplicateProject } = require("../services/projectDuplicationService");
const { attachProjectProgress } = require("../services/projectProgressService");
const path = require("path");
const fs = require("fs");
const multer = require("multer");

// ==========================================
// KONFIGURASI MULTER UNTUK COVER PROYEK
// ==========================================
const coverStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    const dir = "./public/uploads/project-covers";
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase() || ".jpg";
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, `cover-${uniqueSuffix}${ext}`);
  },
});

const uploadCover = multer({
  storage: coverStorage,
  limits: { fileSize: 10 * 1024 * 1024 }, // Maksimal 10MB
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|webp|gif/;
    const extname = allowed.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowed.test(file.mimetype);
    if (extname && mimetype) {
      return cb(null, true);
    }
    cb(new Error("Hanya file gambar (JPG, PNG, WEBP, GIF) yang diperbolehkan!"));
  },
});


// Guard mutasi project: lihat requireProjectManage (mengikuti Pengaturan > Akses).

/**
 * Guard mutasi project (buat/ubah/hapus/cover).
 * OWNER & ADMIN selalu boleh. Role lain mengikuti pengaturan
 * Pengaturan > Akses > Halaman "Project" (level MANAGE).
 * Jadi PELAKSANA/FINANCE/PURCHASING bisa diberi hak buat project
 * tanpa mengubah kode.
 */
async function requireProjectManage(req, res, next) {
  const role = req.user?.role;
  if (role === "OWNER" || role === "ADMIN") return next();
  try {
    const { getUserAccess } = require("../services/permissionService");
    const access = await getUserAccess(prisma, { id: req.user.id, role });
    if (access?.project === "MANAGE") return next();
    return res.status(403).json({
      error: `Role ${role} belum diberi akses Kelola pada halaman Project. Atur di Pengaturan > Akses > Project.`,
    });
  } catch (error) {
    console.error("requireProjectManage error:", error.message);
    return res.status(503).json({ error: "Pemeriksaan akses sedang gagal. Coba lagi." });
  }
}

function isOwnerOrAdmin(user) {
  const role = String(user?.role || "").toUpperCase();
  return role === "OWNER" || role === "ADMIN";
}

// POST /api/projects
// body: { name, location, hspkPeriod, interiorGrade, sipilGrade, categories?, clientId?, clientName? }
router.post(
  "/",
  verifyToken,
  requireProjectManage,
  async (req, res, next) => {
  try {
    const {
      name,
      location,
      hspkPeriod,
      categories,
      clientId,
      clientName,
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: "Nama proyek wajib diisi" });
    }
    if (!location || !location.trim()) {
      return res.status(400).json({ error: "Lokasi wajib diisi" });
    }
    if (!hspkPeriod) {
      return res
        .status(400)
        .json({ error: "Periode data HSPK/AHSP wajib dipilih" });
    }

    const periodNum = Number(hspkPeriod);

    // Kategori aktif diambil sekali, dipakai untuk validasi grade.
    const activeCategories = await prisma.workCategory.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: "asc" },
    });
    const categoryById = new Map(activeCategories.map((c) => [c.id, c]));

    // Kategori wajib dikirim eksplisit. Tidak ada fallback otomatis ke kode
    // SIPIL/INTERIOR karena pilihan project sepenuhnya dinamis.
    const requestedConfigs = Array.isArray(categories) ? categories : [];

    let normalizedCategories;
    try {
      normalizedCategories = normalizeRequiredProjectWorkCategoryConfigs(
        requestedConfigs,
        activeCategories,
      );
    } catch (err) {
      if (err instanceof TypeError) {
        return res.status(400).json({ error: err.message });
      }
      throw err;
    }

    // Kategori project sepenuhnya dinamis; minimal satu kategori aktif sudah
    // divalidasi oleh normalizeRequiredProjectWorkCategoryConfigs().

    // Validasi ketersediaan data HSPK untuk tiap kategori bermode HSPK.
    for (const cfg of normalizedCategories) {
      if (!cfg.isActive || cfg.pricingMode !== "HSPK") continue;
      const category = categoryById.get(cfg.workCategoryId);
      const code = String(category?.code || "").toUpperCase();

      // Utamakan workCategoryId (jalur upload baru); discipline hanya fallback
      // untuk data legacy yang belum punya kategori.
      const dynamicExists = await prisma.jobType.findFirst({
        where: {
          period: periodNum,
          workCategoryId: cfg.workCategoryId,
          grade: cfg.grade,
        },
        select: { id: true },
      });
      if (dynamicExists) continue;

      if (code === "SIPIL" || code === "INTERIOR") {
        const legacyExists = await prisma.jobType.findFirst({
          where: { period: periodNum, discipline: code, grade: cfg.grade },
          select: { id: true },
        });
        if (legacyExists) continue;
      }

      return res.status(400).json({
        error: `Data HSPK ${category?.name || code} periode ${periodNum} grade ${cfg.grade} tidak ditemukan`,
      });
    }

    let finalClientId = clientId;

    if (!finalClientId) {
      if (!clientName || !clientName.trim()) {
        return res
          .status(400)
          .json({ error: "Client wajib dipilih atau diisi nama baru" });
      }
      const existing = await prisma.client.findFirst({
        where: { name: { equals: clientName.trim(), mode: "insensitive" } },
      });
      finalClientId = existing
        ? existing.id
        : (await prisma.client.create({ data: { name: clientName.trim() } }))
            .id;
    }

    const project = await prisma.project.create({
      data: {
        name: name.trim(),
        location: location.trim(),
        hspkPeriod: periodNum,
        // Proyek bersifat general (campuran); disiplin kosong, grade disimpan terpisah.
        discipline: null,
        grade: null,
        interiorGrade: null,
        sipilGrade: null,
        clientId: finalClientId,
        workCategories: {
          create: normalizedCategories.map((cfg) => ({
            workCategory: { connect: { id: cfg.workCategoryId } },
            pricingMode: cfg.pricingMode,
            grade: cfg.grade,
            isActive: cfg.isActive,
          })),
        },
      },
      include: { client: true, workCategories: { include: { workCategory: true } } },
    });

    // Default akses: semua user langsung menjadi anggota project baru, supaya
    // tidak ada yang "tidak masuk project" saat project dibuat.
    const allUsers = await prisma.user.findMany({ select: { id: true } });
    if (allUsers.length > 0) {
      await prisma.projectMember.createMany({
        data: allUsers.map((user) => ({ projectId: project.id, userId: user.id })),
        skipDuplicates: true,
      });
    }

    res.status(201).json(project);
  } catch (err) {
    next(err);
  }
});

// GET /api/projects/:id
router.get("/:id", async (req, res, next) => {
  try {
    // Pembatasan membership: user dengan ProjectMember hanya melihat project anggotanya.
    if (req.projectScope && !req.projectScope.includes(req.params.id)) {
      return res.status(403).json({ error: "Anda bukan anggota project ini." });
    }
    const project = await prisma.project.findUnique({
      where: { id: req.params.id },
      include: {
        client: true,
        pairedProject: true,
        rabItems: true,
        purchaseOrders: true,
        workCategories: { include: { workCategory: true } },
      },
    });
    if (!project)
      return res.status(404).json({ error: "Project tidak ditemukan" });
    const withProgress = await attachProjectProgress(project, {
      includeRabTotal: isOwnerOrAdmin(req.user),
    });
    res.json(withProgress);
  } catch (err) {
    next(err);
  }
});

// GET /api/projects — daftar semua project
router.get("/", async (req, res, next) => {
  try {
    const { clientId, discipline, grade, includeProgress } = req.query;
    const where = {};
    if (req.projectScope) where.id = { in: req.projectScope };
    if (clientId) where.clientId = clientId;
    if (discipline) where.discipline = discipline;
    if (grade) where.grade = grade;

    const projects = await prisma.project.findMany({
      where,
      include: { client: true, workCategories: { include: { workCategory: true } } },
      orderBy: { createdAt: "desc" },
    });
    if (includeProgress === "false") {
      return res.json(projects);
    }
    const withProgress = await attachProjectProgress(projects, {
      includeRabTotal: isOwnerOrAdmin(req.user),
    });
    res.json(withProgress);
  } catch (err) {
    next(err);
  }
});

/** PUT /projects/:id/pair — hubungkan 2 project (misal Civil & Interior) sebagai pasangan */
router.put("/:id/pair", async (req, res, next) => {
  try {
    const { id } = req.params;
    const { pairedProjectId } = req.body;

    if (!pairedProjectId) {
      return res
        .status(400)
        .json({ error: "Field pairedProjectId wajib diisi." });
    }
    if (pairedProjectId === id) {
      return res.status(400).json({
        error: "Project tidak boleh dipasangkan dengan dirinya sendiri.",
      });
    }

    const [projectA, projectB] = await Promise.all([
      prisma.project.findUnique({ where: { id } }),
      prisma.project.findUnique({ where: { id: pairedProjectId } }),
    ]);
    if (!projectA)
      return res.status(404).json({ error: "Project tidak ditemukan." });
    if (!projectB)
      return res
        .status(404)
        .json({ error: "Project pasangan tidak ditemukan." });

    // set pairing dua arah dalam 1 transaction
    const [updatedA] = await prisma.$transaction([
      prisma.project.update({ where: { id }, data: { pairedProjectId } }),
      prisma.project.update({
        where: { id: pairedProjectId },
        data: { pairedProjectId: id },
      }),
    ]);

    res.json({ message: "Project berhasil dipasangkan", data: updatedA });
  } catch (err) {
    next(err);
  }
});

// PUT /api/projects/:id
router.put(
  "/:id",
  verifyToken,
  requireProjectManage,
  async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      name,
      location,
      hspkPeriod,
      categories,
      clientId,
      clientName,
    } = req.body;

    const existing = await prisma.project.findUnique({
      where: { id },
      include: { workCategories: true },
    });
    if (!existing) {
      return res.status(404).json({ error: "Project tidak ditemukan" });
    }

    if (name !== undefined && !String(name).trim()) {
      return res.status(400).json({ error: "Nama proyek wajib diisi" });
    }
    if (location !== undefined && !String(location).trim()) {
      return res.status(400).json({ error: "Lokasi wajib diisi" });
    }

    const finalPeriod = hspkPeriod !== undefined
      ? Number(hspkPeriod)
      : existing.hspkPeriod;
    if (!Number.isInteger(finalPeriod) || finalPeriod < 2000 || finalPeriod > 2100) {
      return res.status(400).json({ error: "Periode data HSPK/AHSP tidak valid" });
    }

    const activeCategories = await prisma.workCategory.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: "asc" },
    });
    const categoryById = new Map(activeCategories.map((category) => [category.id, category]));

    // Edit memakai konfigurasi dinamis dari form. Jika klien lama tidak
    // mengirim categories, pertahankan konfigurasi yang memang sudah tersimpan.
    let requestedConfigs = Array.isArray(categories)
      ? categories
      : existing.workCategories.map((config) => ({
          workCategoryId: config.workCategoryId,
          pricingMode: config.pricingMode,
          grade: config.grade,
          isActive: config.isActive,
        }));

    // Proyek lama yang belum mempunyai ProjectWorkCategory tidak dipaksa ke
    // SIPIL/INTERIOR. UI wajib meminta user memilih kategori dinamis.

    let normalizedCategories;
    try {
      normalizedCategories = normalizeRequiredProjectWorkCategoryConfigs(
        requestedConfigs,
        activeCategories,
      );
    } catch (err) {
      if (err instanceof TypeError) {
        return res.status(400).json({ error: err.message });
      }
      throw err;
    }

    // Mode HSPK wajib menunjuk grade yang benar-benar ada pada periode+kategori.
    for (const config of normalizedCategories) {
      if (!config.isActive || config.pricingMode !== "HSPK") continue;
      const category = categoryById.get(config.workCategoryId);
      const code = String(category?.code || "").toUpperCase();

      const dynamicExists = await prisma.jobType.findFirst({
        where: {
          period: finalPeriod,
          workCategoryId: config.workCategoryId,
          grade: config.grade,
        },
        select: { id: true },
      });
      if (dynamicExists) continue;

      if (code === "SIPIL" || code === "INTERIOR") {
        const legacyExists = await prisma.jobType.findFirst({
          where: { period: finalPeriod, discipline: code, grade: config.grade },
          select: { id: true },
        });
        if (legacyExists) continue;
      }

      return res.status(400).json({
        error: `Data HSPK ${category?.name || code} periode ${finalPeriod} grade ${config.grade} tidak ditemukan`,
      });
    }

    const project = await prisma.$transaction(async (tx) => {
      let finalClientId = clientId || existing.clientId;
      if (!clientId && clientName !== undefined) {
        if (!String(clientName).trim()) {
          throw new TypeError("Client wajib diisi");
        }
        const existingClient = await tx.client.findFirst({
          where: { name: { equals: String(clientName).trim(), mode: "insensitive" } },
        });
        finalClientId = existingClient
          ? existingClient.id
          : (await tx.client.create({ data: { name: String(clientName).trim() } })).id;
      }

      await tx.projectWorkCategory.deleteMany({ where: { projectId: id } });
      await tx.projectWorkCategory.createMany({
        data: normalizedCategories.map((config) => ({
          projectId: id,
          workCategoryId: config.workCategoryId,
          pricingMode: config.pricingMode,
          grade: config.grade,
          isActive: config.isActive,
        })),
      });

      return tx.project.update({
        where: { id },
        data: {
          name: name !== undefined ? String(name).trim() : existing.name,
          location: location !== undefined ? String(location).trim() : existing.location,
          hspkPeriod: finalPeriod,
          discipline: null,
          grade: null,
          interiorGrade: null,
          sipilGrade: null,
          clientId: finalClientId,
        },
        include: {
          client: true,
          workCategories: { include: { workCategory: true } },
        },
      });
    });

    res.json(project);
  } catch (err) {
    if (err instanceof TypeError) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
});

// PUT /api/projects/:id/categories
router.put("/:id/categories", async (req, res, next) => {
  try {
    const { id } = req.params;
    const { categories } = req.body;

    const existing = await prisma.project.findUnique({ where: { id } });
    if (!existing)
      return res.status(404).json({ error: "Project tidak ditemukan" });

    const activeCategories = await prisma.workCategory.findMany({
      where: { isActive: true },
    });
    const normalized = normalizeRequiredProjectWorkCategoryConfigs(
      categories,
      activeCategories,
    );

    await prisma.$transaction(async (tx) => {
      await tx.projectWorkCategory.deleteMany({ where: { projectId: id } });
      await tx.projectWorkCategory.createMany({
        data: normalized.map((cfg) => ({
          projectId: id,
          workCategoryId: cfg.workCategoryId,
          pricingMode: cfg.pricingMode,
          grade: cfg.grade,
          isActive: cfg.isActive,
        })),
      });
    });

    const updated = await prisma.project.findUnique({
      where: { id },
      include: { client: true, workCategories: { include: { workCategory: true } } },
    });
    res.json({ message: "Kategori proyek berhasil disimpan.", data: updated });
  } catch (err) {
    if (err instanceof TypeError) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
});

// POST /api/projects/:id/cover — upload/ganti gambar cover
router.post(
  "/:id/cover",
  verifyToken,
  requireProjectManage,
  (req, res, next) => {
    uploadCover.single("cover")(req, res, (err) => {
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return res.status(400).json({ error: "Ukuran gambar maksimal 10MB." });
        }
        return res.status(400).json({ error: err.message });
      } else if (err) {
        return res.status(400).json({ error: err.message });
      }
      next();
    });
  },
  async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!req.file) {
        return res.status(400).json({ error: "File gambar cover tidak ditemukan." });
      }

      const existing = await prisma.project.findUnique({
        where: { id },
        select: { id: true, coverImage: true },
      });
      if (!existing) {
        if (req.file.path) {
          fs.unlink(req.file.path, () => {});
        }
        return res.status(404).json({ error: "Project tidak ditemukan" });
      }

      const relativeUrl = `/uploads/project-covers/${req.file.filename}`;

      // Hapus cover lama jika ada di uploads/project-covers
      if (
        existing.coverImage &&
        typeof existing.coverImage === "string" &&
        existing.coverImage.startsWith("/uploads/project-covers/")
      ) {
        const oldPath = path.join("./public", existing.coverImage);
        fs.unlink(oldPath, (unlinkErr) => {
          if (unlinkErr && unlinkErr.code !== "ENOENT") {
            console.error("Gagal hapus cover lama:", unlinkErr.message);
          }
        });
      }

      const updated = await prisma.project.update({
        where: { id },
        data: { coverImage: relativeUrl },
        include: {
          client: true,
          workCategories: { include: { workCategory: true } },
        },
      });

      res.json({
        message: "Cover proyek berhasil diperbarui.",
        coverImage: relativeUrl,
        project: updated,
      });
    } catch (err) {
      if (req.file?.path) {
        fs.unlink(req.file.path, () => {});
      }
      next(err);
    }
  }
);

// DELETE /api/projects/:id/cover — hapus cover gambar (kembali ke placeholder)
router.delete(
  "/:id/cover",
  verifyToken,
  requireProjectManage,
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const existing = await prisma.project.findUnique({
        where: { id },
        select: { id: true, coverImage: true },
      });
      if (!existing) {
        return res.status(404).json({ error: "Project tidak ditemukan" });
      }

      if (
        existing.coverImage &&
        typeof existing.coverImage === "string" &&
        existing.coverImage.startsWith("/uploads/project-covers/")
      ) {
        const oldPath = path.join("./public", existing.coverImage);
        fs.unlink(oldPath, (unlinkErr) => {
          if (unlinkErr && unlinkErr.code !== "ENOENT") {
            console.error("Gagal hapus cover:", unlinkErr.message);
          }
        });
      }

      const updated = await prisma.project.update({
        where: { id },
        data: { coverImage: null },
        include: {
          client: true,
          workCategories: { include: { workCategory: true } },
        },
      });

      res.json({
        message: "Cover proyek berhasil dihapus (placeholder aktif).",
        coverImage: null,
        project: updated,
      });
    } catch (err) {
      next(err);
    }
  }
);

// DELETE /api/projects/:id
router.delete(
  "/:id",
  verifyToken,
  requireProjectManage,
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const existing = await prisma.project.findUnique({ where: { id } });
      if (!existing)
        return res.status(404).json({ error: "Project tidak ditemukan" });

      // Hapus Survey beserta area/foto/dimensinya dalam transaksi agar relasi
      // RESTRICT tidak memblokir penghapusan project dan tidak meninggalkan
      // file foto survey pada disk. BV/RAB/TimeSchedule tetap memakai cascade.
      const { surveyPhotoUrls } = await deleteProjectWithSurveys(prisma, existing);
      if (
        existing.coverImage &&
        typeof existing.coverImage === "string" &&
        existing.coverImage.startsWith("/uploads/project-covers/")
      ) {
        fs.unlink(path.join("./public", existing.coverImage), () => {});
      }
      for (const url of surveyPhotoUrls) {
        if (typeof url !== "string" || !url.startsWith("/uploads/surveys/")) continue;
        fs.unlink(path.join("./public", url), (unlinkError) => {
          if (unlinkError && unlinkError.code !== "ENOENT") {
            console.error("Gagal hapus file foto survey:", url, unlinkError.message);
          }
        });
      }

      res.status(204).send();
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/projects/:id/duplicate — duplikat project (hanya BV + RAB).
router.post(
  "/:id/duplicate",
  verifyToken,
  requireProjectManage,
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const result = await prisma.$transaction(
        (tx) => duplicateProject(tx, id),
        { timeout: 120000, maxWait: 15000 },
      );
      if (!result) {
        return res.status(404).json({ error: "Project tidak ditemukan" });
      }
      return res.status(201).json({
        message: "Project berhasil diduplikat (BV + RAB saja).",
        project: result.project,
        summary: result.summary,
      });
    } catch (err) {
      next(err);
    }
  },
);

module.exports = router;
