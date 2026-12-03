/** PUT /rab-items/:id/progress — input/update progress harian lapangan */
"use strict";
const express = require("express");
const prisma = require("../../lib/prisma");
const { buildWorkCategoryItemWhere } = require("../../services/bvCalculationService");
const {
  toUtcDateKey,
  getJakartaTodayKey,
  utcDateFromKey,
  computeItemScheduleTiming,
  statusForProgress,
} = require("../../services/scheduleStatusHelper");
const router = express.Router();

const multer = require("multer");
const path = require("path");
const fs = require("fs");

const PROGRESS_UPLOAD_PREFIX = "/uploads/progress/";
const PROGRESS_UPLOAD_DIR = path.resolve(process.cwd(), "public/uploads/progress");

function resolveSafeProgressPhotoPath(photoUrl) {
  if (typeof photoUrl !== "string") return null;
  const trimmed = photoUrl.trim();
  if (!trimmed.startsWith(PROGRESS_UPLOAD_PREFIX)) return null;
  const relativeName = trimmed.slice(PROGRESS_UPLOAD_PREFIX.length);
  if (
    !relativeName ||
    relativeName.includes("/") ||
    relativeName.includes("\\") ||
    relativeName.includes("..")
  ) {
    return null;
  }
  const resolved = path.resolve(PROGRESS_UPLOAD_DIR, relativeName);
  const dirWithSep = PROGRESS_UPLOAD_DIR.endsWith(path.sep)
    ? PROGRESS_UPLOAD_DIR
    : PROGRESS_UPLOAD_DIR + path.sep;
  if (!resolved.startsWith(dirWithSep)) return null;
  return resolved;
}

// ==========================================
// 2. TAMBAHKAN KONFIGURASI STORAGE DI SINI
// ==========================================
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    if (!fs.existsSync(PROGRESS_UPLOAD_DIR)) {
      fs.mkdirSync(PROGRESS_UPLOAD_DIR, { recursive: true });
    }
    cb(null, PROGRESS_UPLOAD_DIR);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, "progress-" + uniqueSuffix + path.extname(file.originalname));
  },
});
const upload = multer({ storage: storage });

// ==========================================
// 3. UBAH BARIS ROUTER.PUT ANDA MENJADI SEPERTI INI
// (Sisipkan upload.single("foto") di tengahnya)
// ==========================================

router.put(
  "/rab-items/:id/progress",
  upload.array("foto", 50),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { date, progressPercent } = req.body;

      if (!date || progressPercent == null) {
        return res
          .status(400)
          .json({ error: "Field date dan progressPercent wajib diisi." });
      }

      let finalProgress = Number(progressPercent);
      if (finalProgress > 100) finalProgress = 100;


      const rabItem = await prisma.rabItem.findUnique({
        where: { id },
        include: { timeSchedule: true },
      });
      if (!rabItem) {
        return res.status(404).json({ error: "Item RAB tidak ditemukan." });
      }

      // Foto baru yang barusan diupload
      const newPhotoUrls =
        req.files && req.files.length > 0
          ? req.files.map((file) => `/uploads/progress/${file.filename}`)
          : [];

      const normalizedDate = new Date(date);
      if (Number.isNaN(normalizedDate.getTime())) {
        return res.status(400).json({ error: "Format tanggal tidak valid." });
      }
      normalizedDate.setUTCHours(0, 0, 0, 0);
      const targetKey = toUtcDateKey(normalizedDate);

      // Ambil semua progress existing untuk item ini
      const allExisting = await prisma.dailyProgress.findMany({
        where: { rabItemId: id },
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

      const tsEndKey = toUtcDateKey(rabItem.timeSchedule?.endDate);
      if (tsEndKey && targetKey > tsEndKey && !existingProgressForToday) {
        const sumThroughEnd = allExisting.reduce((sum, p) => {
          const pKey = toUtcDateKey(p.date);
          return pKey && pKey <= tsEndKey ? sum + Number(p.progressPercent) : sum;
        }, 0);
        if (sumThroughEnd >= 100) {
          return res.status(400).json({
            error:
              "Item sudah mencapai 100% hingga akhir jadwal Time Schedule sehingga tidak dapat diisi sebagai keterlambatan.",
          });
        }
      }

      if (existingSumExcludingToday + finalProgress > 100) {
        return res.status(400).json({ error: `Total akumulasi progress tidak boleh melebihi 100%. (Progress sebelum hari ini: ${existingSumExcludingToday}%)` });
      }
      
      if (existingSumExcludingToday + finalProgress < 0) {
        return res.status(400).json({ error: `Total akumulasi progress tidak boleh kurang dari 0%. (Progress sebelum hari ini: ${existingSumExcludingToday}%)` });
      }

      const existingProgress = existingProgressForToday;

      // Gabung foto lama + foto baru
      const mergedPhotoUrls = [
        ...(existingProgress?.photoUrls || []),
        ...newPhotoUrls,
      ];

      const updateData = { progressPercent: finalProgress };
      if (mergedPhotoUrls.length > 0) {
        updateData.photoUrls = mergedPhotoUrls;
      }

      const createData = {
        rabItemId: id,
        date: normalizedDate,
        progressPercent: finalProgress,
      };
      if (mergedPhotoUrls.length > 0) {
        createData.photoUrls = mergedPhotoUrls;
      }

      const progress = await prisma.dailyProgress.upsert({
        where: {
          rabItemId_date: { rabItemId: id, date: normalizedDate },
        },
        update: updateData,
        create: createData,
      });

      res.status(200).json({
        message: "Progres dan foto-foto berhasil disimpan!",
        data: progress,
      });
    } catch (error) {
      console.error("Error Set Daily Progress:", error);
      res
        .status(500)
        .json({ error: error.message || "Terjadi kesalahan pada server." });
    }
  },
);

/** DELETE /rab-items/:id/progress/photo — hapus satu foto progress harian */
router.delete("/rab-items/:id/progress/photo", async (req, res) => {
  try {
    const { id } = req.params;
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

    const existingProgress = await prisma.dailyProgress.findUnique({
      where: {
        rabItemId_date: { rabItemId: id, date: normalizedDate },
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

    fs.unlink(safeFilePath, (err) => {
      if (err && err.code !== "ENOENT") {
        console.error(
          "Gagal menghapus file foto progress:",
          safeFilePath,
          err.message,
        );
      }
    });

    return res.status(200).json({
      message: "Foto berhasil dihapus.",
      data: updated,
    });
  } catch (error) {
    console.error("Error Delete Progress Photo:", error);
    return res
      .status(500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

/** GET /projects/:projectId/join-opname — breakdown progress harian per item */
router.get("/projects/:projectId/join-opname", async (req, res) => {
  try {
    const { projectId } = req.params;
    const { discipline, workCategoryId, workSubCategoryId } = req.query;

    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project)
      return res.status(404).json({ error: "Project tidak ditemukan." });

    let itemWhere = {};
    if (workCategoryId) {
      const config = await prisma.projectWorkCategory.findUnique({
        where: { projectId_workCategoryId: { projectId, workCategoryId } },
        include: { workCategory: true },
      });
      if (config && config.isActive && config.workCategory?.isActive) {
        itemWhere = buildWorkCategoryItemWhere({ workCategoryId, categoryCode: config.workCategory.code });
      }
    } else if (discipline && discipline !== 'General') {
      itemWhere = buildWorkCategoryItemWhere({ categoryCode: discipline });
    }

    // reuse pola query yang sama kayak time-schedule (group -> items, + ungrouped)
    const groups = await prisma.rabGroup.findMany({
      where: { projectId, parentId: null },
      include: {
        items: {
          where: Object.keys(itemWhere).length > 0 ? itemWhere : undefined,
          include: {
            dailyProgress: true,
            timeSchedule: true,
            bvItem: {
              select: {
                id: true,
                parentBvItemId: true,
                workCategoryId: true,
                workSubCategoryId: true,
                workCategory: true,
                workSubCategory: true,
              },
            },
            workCategory: true,
            workSubCategory: true,
          },
          orderBy: { order: "asc" },
        },
        children: {
          include: {
            items: {
              where: Object.keys(itemWhere).length > 0 ? itemWhere : undefined,
              include: {
                dailyProgress: true,
                timeSchedule: true,
                bvItem: {
                  select: {
                    id: true,
                    parentBvItemId: true,
                    workCategoryId: true,
                    workSubCategoryId: true,
                    workCategory: true,
                    workSubCategory: true,
                  },
                },
                workCategory: true,
                workSubCategory: true,
              },
              orderBy: { order: "asc" },
            },
          },
          orderBy: { order: "asc" },
        },
      },
      orderBy: { order: "asc" },
    });

    const ungroupedItems = await prisma.rabItem.findMany({
      where: {
        projectId,
        groupId: null,
        ...itemWhere,
      },
      include: {
        dailyProgress: true,
        timeSchedule: true,
        bvItem: {
          select: {
            id: true,
            parentBvItemId: true,
            workCategoryId: true,
            workSubCategoryId: true,
            workCategory: true,
            workSubCategory: true,
          },
        },
        workCategory: true,
        workSubCategory: true,
      },
      orderBy: { order: "asc" },
    });

    const allRabItems = [];
    groups.forEach((group) => {
      allRabItems.push(
        ...group.items.map((it) => ({
          ...it,
          groupName: group.name.toUpperCase(),
        })),
      );
      (group.children || []).forEach((sub) => {
        allRabItems.push(
          ...sub.items.map((it) => ({ ...it, groupName: sub.name })),
        );
      });
    });
    allRabItems.push(
      ...ungroupedItems.map((it) => ({ ...it, groupName: "Tanpa Group" })),
    );

    let rabItems = allRabItems;
    if (workSubCategoryId) {
      // Pilihan B: Ambil item anak yang cocok DITAMBAH item parent-nya
      const matchingChildItems = allRabItems.filter(
        (it) => it.workSubCategoryId === workSubCategoryId,
      );
      const matchingParentBvItemIds = new Set(
        matchingChildItems.map((it) => it.bvItem?.parentBvItemId).filter(Boolean),
      );
      const matchingParentRabItemIds = new Set(
        matchingChildItems.map((it) => it.parentId).filter(Boolean),
      );

      rabItems = allRabItems.filter((it) => {
        if (it.workSubCategoryId === workSubCategoryId) return true;
        if (matchingParentBvItemIds.has(it.bvItem?.id)) return true;
        if (matchingParentRabItemIds.has(it.id)) return true;
        return false;
      });
    }

    const parentBvItemIds = new Set(
      allRabItems.map((it) => it.bvItem?.parentBvItemId).filter(Boolean),
    );
    const parentRabItemIds = new Set(
      allRabItems.map((it) => it.parentId).filter(Boolean),
    );
    const isParentWithChildren = (it) =>
      parentBvItemIds.has(it.bvItem?.id) || parentRabItemIds.has(it.id);

    const totalContract = rabItems.reduce((sum, it) => {
      if (isParentWithChildren(it)) return sum;
      return sum + Number(it.rabTotalPrice ?? 0);
    }, 0);

    const todayKey = getJakartaTodayKey();

    // Rentang tanggal mencakup jadwal TS + realisasi early/late + hari ini jika ada item telat aktif
    const timeSchedulesAgg = await prisma.timeSchedule.aggregate({
      where: { rabItem: { projectId } },
      _min: { startDate: true },
      _max: { endDate: true },
    });

    const projectStartKey = toUtcDateKey(project.startDate);
    let rangeStartKey = projectStartKey;
    let rangeEndKey = projectStartKey;

    const minTsStartKey = toUtcDateKey(timeSchedulesAgg._min?.startDate);
    const maxTsEndKey = toUtcDateKey(timeSchedulesAgg._max?.endDate);
    if (minTsStartKey && (!rangeStartKey || minTsStartKey < rangeStartKey)) {
      rangeStartKey = minTsStartKey;
    }
    if (maxTsEndKey && (!rangeEndKey || maxTsEndKey > rangeEndKey)) {
      rangeEndKey = maxTsEndKey;
    }

    let hasActiveLateItem = false;
    allRabItems.forEach((it) => {
      if (isParentWithChildren(it)) return;
      const timing = computeItemScheduleTiming({
        timeSchedule: it.timeSchedule,
        dailyProgress: it.dailyProgress,
        hasChildren: false,
        referenceDateKey: todayKey,
      });
      if (timing.isActiveLate) hasActiveLateItem = true;
      (it.dailyProgress || []).forEach((p) => {
        const pKey = toUtcDateKey(p.date);
        if (!pKey) return;
        if (!rangeStartKey || pKey < rangeStartKey) rangeStartKey = pKey;
        if (!rangeEndKey || pKey > rangeEndKey) rangeEndKey = pKey;
      });
    });

    if (hasActiveLateItem && (!rangeEndKey || todayKey > rangeEndKey)) {
      rangeEndKey = todayKey;
    }

    let totalDays = 0;
    const days = [];
    if (rangeStartKey && rangeEndKey && rangeEndKey >= rangeStartKey) {
      const startUtc = utcDateFromKey(rangeStartKey);
      const endUtc = utcDateFromKey(rangeEndKey);
      const baseUtc = projectStartKey ? utcDateFromKey(projectStartKey) : startUtc;
      const spanDays = Math.round((endUtc.getTime() - startUtc.getTime()) / 86400000) + 1;
      totalDays = Math.max(0, spanDays);

      for (let d = 0; d < totalDays; d++) {
        const date = new Date(startUtc.getTime() + d * 86400000);
        const diffFromBase = Math.round((date.getTime() - baseUtc.getTime()) / 86400000);
        const dayNumber = diffFromBase >= 0 ? diffFromBase + 1 : diffFromBase;
        days.push({ dayNumber, date });
      }
    }

    function statusFor(rekapPercent, timing) {
      const base = statusForProgress(rekapPercent);
      if (base === "SELESAI" && timing?.isCompletedLate) {
        return "SELESAI (TELAT)";
      }
      return base;
    }

    // Pemetaan id parent RabItem untuk anak-anaknya
    const bvIdToRabItemId = new Map();
    rabItems.forEach((it) => {
      if (it.bvItem?.id) bvIdToRabItemId.set(it.bvItem.id, it.id);
    });

    const itemsData = rabItems.map(it => {
      const hasChildren = isParentWithChildren(it);
      
      let sumProgress = 0;
      const progressEntries = {};
      const progressByDate = new Map(
        (it.dailyProgress || []).map((p) => {
          const pVal = Number(p.progressPercent);
          sumProgress += pVal;
          const dateKey = toUtcDateKey(p.date);
          const entry = { percent: pVal, photoUrls: p.photoUrls || [] };
          if (dateKey) progressEntries[dateKey] = entry;
          return [dateKey, entry];
        })
      );

      const timing = computeItemScheduleTiming({
        timeSchedule: it.timeSchedule,
        dailyProgress: it.dailyProgress,
        hasChildren,
        referenceDateKey: todayKey,
      });
      
      const actualRabTotal = hasChildren ? null : Number(it.rabTotalPrice ?? 0);
      const weight = hasChildren
        ? null
        : (totalContract > 0 ? (actualRabTotal / totalContract) * 100 : 0);

      return {
        it,
        hasChildren,
        actualRabTotal,
        weight,
        progressByDate,
        progressEntries,
        timing,
        maxProgressSoFar: Math.min(100, Math.max(0, sumProgress))
      };
    });

    const items = itemsData.map((data) => {
      const { it, hasChildren, actualRabTotal, weight, progressByDate, progressEntries, timing } = data;

      const rekapProgress = hasChildren ? null : timing.rekapProgress;
      const tsStartKey = timing.tsStartKey;
      const tsEndKey = timing.tsEndKey;
      const hasSchedule = timing.hasSchedule;

      const dailyBreakdown = days.map((day) => {
        const key = toUtcDateKey(day.date);

        const pData = hasChildren ? null : progressByDate.get(key);
        
        const progress = pData ? pData.percent : 0;
        const photoUrls = pData ? pData.photoUrls : [];
        const hasActualWork = !!(pData && (pData.percent > 0 || (pData.photoUrls || []).length > 0));

        const inSchedule = hasSchedule
          ? key >= tsStartKey && key <= tsEndKey
          : true;

        let timingTag = null;
        if (!hasChildren && hasSchedule) {
          if (key < tsStartKey && hasActualWork) {
            timingTag = "EARLY";
          } else if (key > tsEndKey && (hasActualWork || (rekapProgress < 100 && key <= todayKey))) {
            timingTag = "LATE";
          }
        }

        return {
          dayNumber: day.dayNumber,
          date: day.date,
          progress,
          photoUrls,
          bobot: hasChildren ? null : weight * (progress / 100),
          volume: hasChildren ? null : (progress / 100) * Number(it.volume),
          inSchedule,
          hasProgress: !!pData,
          timingTag,
        };
      });

      const isChild = !!(it.bvItem?.parentBvItemId || it.parentId);
      const parentRabItemId =
        it.parentId ||
        (it.bvItem?.parentBvItemId ? bvIdToRabItemId.get(it.bvItem.parentBvItemId) || null : null);
      const workCategory = it.workCategory || it.bvItem?.workCategory;
      const workSubCategory = it.workSubCategory || it.bvItem?.workSubCategory;

      return {
        rabItemId: it.id,
        parentRabItemId,
        name: it.name,
        paymentUnit: hasChildren ? null : it.paymentUnit,
        volume: hasChildren ? null : it.volume,
        rabTotalPrice: actualRabTotal,
        satuanHarga: hasChildren ? null : it.rabUnitPrice,
        weight,
        groupId: it.groupId,
        groupName: it.groupName,
        isChild,
        hasChildren,
        hasSchedule,
        startDate: tsStartKey,
        endDate: tsEndKey,
        isEarly: timing.isEarly,
        isLate: timing.isLate,
        isActiveLate: timing.isActiveLate,
        isCompletedLate: timing.isCompletedLate,
        earlyDates: timing.earlyDates,
        lateDates: timing.lateDates,
        firstProgressDate: timing.firstProgressDate,
        lastProgressDate: timing.lastProgressDate,
        progressEntries: hasChildren ? {} : progressEntries,
        discipline: it.discipline,
        workCategoryId: it.workCategoryId || it.bvItem?.workCategoryId,
        workCategoryCode: workCategory ? workCategory.code : null,
        workCategoryName: workCategory ? workCategory.name : null,
        workSubCategoryId: it.workSubCategoryId || it.bvItem?.workSubCategoryId,
        workSubCategoryCode: workSubCategory ? workSubCategory.code : null,
        workSubCategoryName: workSubCategory ? workSubCategory.name : null,
        workSubCategory: workSubCategory ? {
          id: workSubCategory.id,
          code: workSubCategory.code,
          name: workSubCategory.name,
        } : null,
        dailyBreakdown,
        rekapProgress,
        status: hasChildren ? null : statusFor(rekapProgress, timing),
        isByOwner: it.isByOwner,
        isStip: it.isStip,
      };
    });

    res.json({
      projectId,
      startDate: project.startDate,
      totalDays,
      days,
      items,
    });
  } catch (error) {
    console.error("Error Get Join Opname:", error);
    res
      .status(500)
      .json({ error: error.message || "Terjadi kesalahan pada server." });
  }
});

module.exports = router;
