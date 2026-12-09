"use strict";

const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const prisma = require("../../lib/prisma");
const { toUtcDateKey } = require("../../services/scheduleStatusHelper");
const {
  UNLOCKED_SPK_STATUSES,
  SUBCON_UPLOAD_PREFIX,
  SUBCON_UPLOAD_DIR,
  PROGRESS_UPLOAD_PREFIX,
  PROGRESS_UPLOAD_DIR,
  resolveSafeSubconPhotoPath,
  resolveSafeProgressPhotoPath,
  unlinkSubconPhotoFiles,
  unlinkProgressPhotoFiles,
  loadSubconProjectContext,
  buildJoinOpnameSubconPayload,
} = require("../../services/joinOpnameSubconService");
const {
  loadEffectiveProgressContext,
  isRabItemCoveredByUnlockedSubcon,
} = require("../../services/effectiveProgressService");

const router = express.Router();

function makeDiskUpload(targetDir, filePrefix) {
  const storage = multer.diskStorage({
    destination: function (_req, _file, cb) {
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
      cb(null, targetDir);
    },
    filename: function (_req, file, cb) {
      const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
      cb(null, filePrefix + uniqueSuffix + path.extname(file.originalname));
    },
  });
  return multer({ storage });
}

const upload = makeDiskUpload(SUBCON_UPLOAD_DIR, "progress-subcon-");
const nonSubconUpload = makeDiskUpload(PROGRESS_UPLOAD_DIR, "progress-");

function validateAndComputeDailyProgressSave({
  allExisting,
  normalizedDate,
  targetKey,
  tsEndKey,
  rawProgressPercent,
}) {
  let finalProgress = Number(rawProgressPercent);
  if (!Number.isFinite(finalProgress)) {
    return { error: "Nilai progress tidak valid." };
  }
  if (finalProgress > 100) finalProgress = 100;

  let existingSumExcludingToday = 0;
  let existingProgressForToday = null;
  for (const p of allExisting || []) {
    if (p.date.getTime() === normalizedDate.getTime()) {
      existingProgressForToday = p;
    } else {
      existingSumExcludingToday += Number(p.progressPercent);
    }
  }

  if (tsEndKey && targetKey > tsEndKey && !existingProgressForToday) {
    const sumThroughEnd = (allExisting || []).reduce((sum, p) => {
      const pKey = toUtcDateKey(p.date);
      return pKey && pKey <= tsEndKey ? sum + Number(p.progressPercent) : sum;
    }, 0);
    if (sumThroughEnd >= 100) {
      return {
        error:
          "Item sudah mencapai 100% hingga akhir jadwal Time Schedule sehingga tidak dapat diisi sebagai keterlambatan.",
      };
    }
  }

  if (existingSumExcludingToday + finalProgress > 100) {
    return {
      error: `Total akumulasi progress tidak boleh melebihi 100%. (Progress sebelum hari ini: ${existingSumExcludingToday}%)`,
    };
  }

  if (existingSumExcludingToday + finalProgress < 0) {
    return {
      error: `Total akumulasi progress tidak boleh kurang dari 0%. (Progress sebelum hari ini: ${existingSumExcludingToday}%)`,
    };
  }

  return { finalProgress, existingProgressForToday };
}

/**
 * Resolve item scope pada SPK Subcon (memastikan item memang ada di workScope
 * dan SPK sudah berstatus DITANDATANGANI / SELESAI).
 */
async function findUnlockedSubconScopeItem(spkContractId, poJasaItemId) {
  const contract = await prisma.spkContract.findUnique({
    where: { id: spkContractId },
    select: { id: true, projectId: true, type: true, status: true, snapshot: true },
  });
  if (!contract || contract.type !== "SUBCON") {
    return { errorStatus: 404, error: "SPK Subcon tidak ditemukan." };
  }
  if (!UNLOCKED_SPK_STATUSES.includes(contract.status)) {
    return {
      errorStatus: 403,
      error: "SPK Subcon belum ditandatangani sehingga Join Opname Subcon tidak dapat diisi.",
    };
  }
  const scopes = Array.isArray(contract.snapshot?.workScope)
    ? contract.snapshot.workScope
    : [];
  const scopeItem = scopes.find(
    (s) => (s?.poJasaItemId || s?.rabItemId) === poJasaItemId,
  );
  if (!scopeItem) {
    return {
      errorStatus: 404,
      error: "Item pekerjaan tidak terdaftar dalam ruang lingkup SPK Subcon ini.",
    };
  }

  // Resolve rabItemId asli (fallback ke PurchaseOrderItem untuk SPK Subcon lama)
  let rabItemId = null;
  if (scopeItem.rabItemId && scopeItem.rabItemId !== scopeItem.poJasaItemId) {
    rabItemId = scopeItem.rabItemId;
  } else if (prisma.purchaseOrderItem?.findUnique) {
    const poItem = await prisma.purchaseOrderItem.findUnique({
      where: { id: poJasaItemId },
      select: { rabItemId: true },
    });
    rabItemId = poItem?.rabItemId || null;
  }

  let timeSchedule = null;
  if (rabItemId && prisma.rabItem?.findUnique) {
    const rab = await prisma.rabItem.findUnique({
      where: { id: rabItemId },
      select: { id: true, timeSchedule: true },
    });
    timeSchedule = rab?.timeSchedule || null;
  }

  return { contract, scopeItem, rabItemId, timeSchedule };
}

/** GET /projects/:projectId/join-opname-subcon — daftar kategori + breakdown item SPK Subcon */
router.get("/projects/:projectId/join-opname-subcon", async (req, res) => {
  try {
    const { projectId } = req.params;
    const { workCategoryId, discipline, workSubCategoryId } = req.query;

    const context = await loadSubconProjectContext(prisma, projectId);
    if (!context) {
      return res.status(404).json({ error: "Project tidak ditemukan." });
    }

    const payload = buildJoinOpnameSubconPayload(context, {
      workCategoryId: workCategoryId || null,
      discipline: discipline || null,
      workSubCategoryId: workSubCategoryId || null,
    });
    return res.json(payload);
  } catch (error) {
    console.error("Error Get Join Opname Subcon:", error);
    return res
      .status(500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

/** PUT /join-opname-subcon/non-subcon/:rabItemId/progress — simpan progress & foto item Non-Subcon */
router.put(
  "/join-opname-subcon/non-subcon/:rabItemId/progress",
  nonSubconUpload.array("foto", 50),
  async (req, res) => {
    const cleanupUploadedFiles = () => {
      if (Array.isArray(req.files) && req.files.length > 0) {
        unlinkProgressPhotoFiles(
          req.files.map((file) => `${PROGRESS_UPLOAD_PREFIX}${file.filename}`),
        );
      }
    };
    const fail = (status, errorMsg) => {
      cleanupUploadedFiles();
      return res.status(status).json({ error: errorMsg });
    };

    try {
      const { rabItemId } = req.params;
      const { date, progressPercent } = req.body;

      if (!date || progressPercent == null) {
        return fail(400, "Field date dan progressPercent wajib diisi.");
      }

      const rabItem = await prisma.rabItem.findUnique({
        where: { id: rabItemId },
        include: { timeSchedule: true },
      });
      if (!rabItem) {
        return fail(404, "Item RAB tidak ditemukan.");
      }
      if (rabItem.isHeaderOnly) {
        return fail(400, "Item header tidak dapat diisi progress.");
      }

      const effectiveCtx = await loadEffectiveProgressContext(prisma, [
        rabItem.projectId,
      ]);
      if (
        isRabItemCoveredByUnlockedSubcon(
          effectiveCtx,
          rabItem.projectId,
          rabItem.id,
        )
      ) {
        return fail(
          403,
          "Item ini sudah terdaftar di SPK Subcon aktif. Silakan input progress melalui kategori SPK Subcon terkait.",
        );
      }

      const normalizedDate = new Date(date);
      if (Number.isNaN(normalizedDate.getTime())) {
        return fail(400, "Format tanggal tidak valid.");
      }
      normalizedDate.setUTCHours(0, 0, 0, 0);
      const targetKey = toUtcDateKey(normalizedDate);

      const allExisting = await prisma.dailyProgress.findMany({
        where: { rabItemId },
      });

      const validated = validateAndComputeDailyProgressSave({
        allExisting,
        normalizedDate,
        targetKey,
        tsEndKey: toUtcDateKey(rabItem.timeSchedule?.endDate),
        rawProgressPercent: progressPercent,
      });
      if (validated.error) {
        return fail(400, validated.error);
      }

      const newPhotoUrls =
        req.files && req.files.length > 0
          ? req.files.map((file) => `${PROGRESS_UPLOAD_PREFIX}${file.filename}`)
          : [];
      const mergedPhotoUrls = [
        ...(validated.existingProgressForToday?.photoUrls || []),
        ...newPhotoUrls,
      ];

      const updateData = { progressPercent: validated.finalProgress };
      if (mergedPhotoUrls.length > 0) {
        updateData.photoUrls = mergedPhotoUrls;
      }

      const createData = {
        rabItemId,
        date: normalizedDate,
        progressPercent: validated.finalProgress,
      };
      if (mergedPhotoUrls.length > 0) {
        createData.photoUrls = mergedPhotoUrls;
      }

      const progress = await prisma.dailyProgress.upsert({
        where: {
          rabItemId_date: { rabItemId, date: normalizedDate },
        },
        update: updateData,
        create: createData,
      });

      return res.status(200).json({
        message: "Progres dan foto item Non-Subcon berhasil disimpan!",
        data: progress,
      });
    } catch (error) {
      cleanupUploadedFiles();
      console.error("Error Set Daily Progress Non-Subcon:", error);
      return res
        .status(500)
        .json({ error: error.message || "Terjadi kesalahan pada server." });
    }
  },
);

/** DELETE /join-opname-subcon/non-subcon/:rabItemId/progress/photo — hapus satu foto item Non-Subcon */
router.delete(
  "/join-opname-subcon/non-subcon/:rabItemId/progress/photo",
  async (req, res) => {
    try {
      const { rabItemId } = req.params;
      const rawDate = req.body?.date ?? req.query?.date;
      const rawPhotoUrl = req.body?.photoUrl ?? req.query?.photoUrl;

      if (!rawDate || !rawPhotoUrl) {
        return res
          .status(400)
          .json({ error: "Field date dan photoUrl wajib diisi." });
      }

      const normalizedDate = new Date(rawDate);
      if (Number.isNaN(normalizedDate.getTime())) {
        return res.status(400).json({ error: "Format tanggal tidak valid." });
      }
      normalizedDate.setUTCHours(0, 0, 0, 0);

      const photoUrl = String(rawPhotoUrl).trim();
      const safeFilePath = resolveSafeProgressPhotoPath(photoUrl);
      if (!safeFilePath) {
        return res.status(400).json({ error: "URL foto tidak valid." });
      }

      if (prisma.rabItem?.findUnique) {
        const rabItem = await prisma.rabItem.findUnique({
          where: { id: rabItemId },
          select: { id: true, projectId: true },
        });
        if (rabItem?.projectId) {
          const effectiveCtx = await loadEffectiveProgressContext(prisma, [
            rabItem.projectId,
          ]);
          if (
            isRabItemCoveredByUnlockedSubcon(
              effectiveCtx,
              rabItem.projectId,
              rabItem.id,
            )
          ) {
            return res.status(403).json({
              error:
                "Item ini sudah terdaftar di SPK Subcon aktif. Silakan kelola foto melalui kategori SPK Subcon terkait.",
            });
          }
        }
      }

      const existingProgress = await prisma.dailyProgress.findUnique({
        where: {
          rabItemId_date: { rabItemId, date: normalizedDate },
        },
      });

      if (!existingProgress) {
        return res.status(404).json({
          error: "Data progress pada tanggal tersebut tidak ditemukan.",
        });
      }

      const currentPhotos = Array.isArray(existingProgress.photoUrls)
        ? existingProgress.photoUrls
        : [];
      if (!currentPhotos.includes(photoUrl)) {
        return res.status(404).json({
          error: "Foto tidak ditemukan pada progress tanggal tersebut.",
        });
      }

      const updatedPhotoUrls = currentPhotos.filter((u) => u !== photoUrl);
      const updated = await prisma.dailyProgress.update({
        where: { id: existingProgress.id },
        data: { photoUrls: updatedPhotoUrls },
      });

      unlinkProgressPhotoFiles([photoUrl]);

      return res.status(200).json({
        message: "Foto berhasil dihapus.",
        data: updated,
      });
    } catch (error) {
      console.error("Error Delete Progress Photo Non-Subcon:", error);
      return res
        .status(500)
        .json({ error: error.message || "Terjadi kesalahan pada server." });
    }
  },
);

/** PUT /join-opname-subcon/:spkContractId/:poJasaItemId/progress — simpan progress harian & foto */
router.put(
  "/join-opname-subcon/:spkContractId/:poJasaItemId/progress",
  upload.array("foto", 50),
  async (req, res) => {
    const cleanupUploadedFiles = () => {
      if (Array.isArray(req.files) && req.files.length > 0) {
        unlinkSubconPhotoFiles(
          req.files.map((file) => `${SUBCON_UPLOAD_PREFIX}${file.filename}`),
        );
      }
    };
    const fail = (status, errorMsg) => {
      cleanupUploadedFiles();
      return res.status(status).json({ error: errorMsg });
    };

    try {
      const { spkContractId, poJasaItemId } = req.params;
      const { date, progressPercent } = req.body;

      if (!date || progressPercent == null) {
        return fail(400, "Field date dan progressPercent wajib diisi.");
      }

      const resolved = await findUnlockedSubconScopeItem(
        spkContractId,
        poJasaItemId,
      );
      if (resolved.error) {
        return fail(resolved.errorStatus, resolved.error);
      }

      const normalizedDate = new Date(date);
      if (Number.isNaN(normalizedDate.getTime())) {
        return fail(400, "Format tanggal tidak valid.");
      }
      normalizedDate.setUTCHours(0, 0, 0, 0);
      const targetKey = toUtcDateKey(normalizedDate);

      const allExisting = await prisma.dailyProgressSubcon.findMany({
        where: { spkContractId, poJasaItemId },
      });

      const validated = validateAndComputeDailyProgressSave({
        allExisting,
        normalizedDate,
        targetKey,
        tsEndKey: toUtcDateKey(resolved.timeSchedule?.endDate),
        rawProgressPercent: progressPercent,
      });
      if (validated.error) {
        return fail(400, validated.error);
      }

      const finalProgress = validated.finalProgress;
      const existingProgressForToday = validated.existingProgressForToday;

      const newPhotoUrls =
        req.files && req.files.length > 0
          ? req.files.map((file) => `${SUBCON_UPLOAD_PREFIX}${file.filename}`)
          : [];

      const mergedPhotoUrls = [
        ...(existingProgressForToday?.photoUrls || []),
        ...newPhotoUrls,
      ];

      const updateData = { progressPercent: finalProgress };
      if (mergedPhotoUrls.length > 0) {
        updateData.photoUrls = mergedPhotoUrls;
      }

      const createData = {
        spkContractId,
        poJasaItemId,
        rabItemId: resolved.rabItemId,
        date: normalizedDate,
        progressPercent: finalProgress,
      };
      if (mergedPhotoUrls.length > 0) {
        createData.photoUrls = mergedPhotoUrls;
      }

      const progress = await prisma.dailyProgressSubcon.upsert({
        where: {
          spkContractId_poJasaItemId_date: {
            spkContractId,
            poJasaItemId,
            date: normalizedDate,
          },
        },
        update: updateData,
        create: createData,
      });

      return res.status(200).json({
        message: "Progres dan foto JO Subcon berhasil disimpan!",
        data: progress,
      });
    } catch (error) {
      cleanupUploadedFiles();
      console.error("Error Set Daily Progress Subcon:", error);
      return res
        .status(500)
        .json({ error: error.message || "Terjadi kesalahan pada server." });
    }
  },
);

/** DELETE /join-opname-subcon/:spkContractId/:poJasaItemId/progress/photo — hapus satu foto */
router.delete(
  "/join-opname-subcon/:spkContractId/:poJasaItemId/progress/photo",
  async (req, res) => {
    try {
      const { spkContractId, poJasaItemId } = req.params;
      const rawDate = req.body?.date ?? req.query?.date;
      const rawPhotoUrl = req.body?.photoUrl ?? req.query?.photoUrl;

      if (!rawDate || !rawPhotoUrl) {
        return res
          .status(400)
          .json({ error: "Field date dan photoUrl wajib diisi." });
      }

      const normalizedDate = new Date(rawDate);
      if (Number.isNaN(normalizedDate.getTime())) {
        return res.status(400).json({ error: "Format tanggal tidak valid." });
      }
      normalizedDate.setUTCHours(0, 0, 0, 0);

      const photoUrl = String(rawPhotoUrl).trim();
      const safeFilePath = resolveSafeSubconPhotoPath(photoUrl);
      if (!safeFilePath) {
        return res.status(400).json({ error: "URL foto tidak valid." });
      }

      const existingProgress = await prisma.dailyProgressSubcon.findUnique({
        where: {
          spkContractId_poJasaItemId_date: {
            spkContractId,
            poJasaItemId,
            date: normalizedDate,
          },
        },
      });

      if (!existingProgress) {
        return res.status(404).json({
          error: "Data progress pada tanggal tersebut tidak ditemukan.",
        });
      }

      const currentPhotos = Array.isArray(existingProgress.photoUrls)
        ? existingProgress.photoUrls
        : [];
      if (!currentPhotos.includes(photoUrl)) {
        return res.status(404).json({
          error: "Foto tidak ditemukan pada progress tanggal tersebut.",
        });
      }

      const updatedPhotoUrls = currentPhotos.filter((u) => u !== photoUrl);
      const updated = await prisma.dailyProgressSubcon.update({
        where: { id: existingProgress.id },
        data: { photoUrls: updatedPhotoUrls },
      });

      unlinkSubconPhotoFiles([photoUrl]);

      return res.status(200).json({
        message: "Foto berhasil dihapus.",
        data: updated,
      });
    } catch (error) {
      console.error("Error Delete Progress Photo Subcon:", error);
      return res
        .status(500)
        .json({ error: error.message || "Terjadi kesalahan pada server." });
    }
  },
);

module.exports = router;
