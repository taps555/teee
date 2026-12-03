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
  resolveSafeSubconPhotoPath,
  unlinkSubconPhotoFiles,
  loadSubconProjectContext,
  buildJoinOpnameSubconPayload,
} = require("../../services/joinOpnameSubconService");

const router = express.Router();

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    if (!fs.existsSync(SUBCON_UPLOAD_DIR)) {
      fs.mkdirSync(SUBCON_UPLOAD_DIR, { recursive: true });
    }
    cb(null, SUBCON_UPLOAD_DIR);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, "progress-subcon-" + uniqueSuffix + path.extname(file.originalname));
  },
});
const upload = multer({ storage });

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

      let finalProgress = Number(progressPercent);
      if (!Number.isFinite(finalProgress)) {
        return fail(400, "Nilai progress tidak valid.");
      }
      if (finalProgress > 100) finalProgress = 100;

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

      let existingSumExcludingToday = 0;
      let existingProgressForToday = null;
      for (const p of allExisting) {
        if (p.date.getTime() === normalizedDate.getTime()) {
          existingProgressForToday = p;
        } else {
          existingSumExcludingToday += Number(p.progressPercent);
        }
      }

      const tsEndKey = toUtcDateKey(resolved.timeSchedule?.endDate);
      if (tsEndKey && targetKey > tsEndKey && !existingProgressForToday) {
        const sumThroughEnd = allExisting.reduce((sum, p) => {
          const pKey = toUtcDateKey(p.date);
          return pKey && pKey <= tsEndKey ? sum + Number(p.progressPercent) : sum;
        }, 0);
        if (sumThroughEnd >= 100) {
          return fail(
            400,
            "Item sudah mencapai 100% hingga akhir jadwal Time Schedule sehingga tidak dapat diisi sebagai keterlambatan.",
          );
        }
      }

      if (existingSumExcludingToday + finalProgress > 100) {
        return fail(
          400,
          `Total akumulasi progress tidak boleh melebihi 100%. (Progress sebelum hari ini: ${existingSumExcludingToday}%)`,
        );
      }

      if (existingSumExcludingToday + finalProgress < 0) {
        return fail(
          400,
          `Total akumulasi progress tidak boleh kurang dari 0%. (Progress sebelum hari ini: ${existingSumExcludingToday}%)`,
        );
      }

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
