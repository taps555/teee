/** PUT /rab-items/:id/progress — dikunci (input progress dipindahkan ke Join Opname Subcon) */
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
const {
  loadEffectiveProgressContext,
  resolveEffectiveDailyProgress,
  buildDailySummary,
} = require("../../services/effectiveProgressService");
const router = express.Router();

const READ_ONLY_CLIENT_MESSAGE =
  "Join Opname Client bersifat read-only. Input progress dan upload foto hanya dapat dilakukan melalui halaman Join Opname Subcon.";

router.put("/rab-items/:id/progress", async (req, res) => {
  return res.status(403).json({ error: READ_ONLY_CLIENT_MESSAGE });
});

/** DELETE /rab-items/:id/progress/photo — dikunci (read-only) */
router.delete("/rab-items/:id/progress/photo", async (req, res) => {
  return res.status(403).json({ error: READ_ONLY_CLIENT_MESSAGE });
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

    const effectiveCtx = await loadEffectiveProgressContext(prisma, [projectId]);
    for (const it of allRabItems) {
      const eff = resolveEffectiveDailyProgress(
        effectiveCtx,
        projectId,
        it.id,
        it.dailyProgress,
      );
      it.dailyProgress = eff.entries;
      it.progressSource = eff.source;
      it.isSubconMapped = eff.isSubconMapped;
    }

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
      return sum + Number(it.rapTotalPrice ?? 0);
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
      
      const actualRapTotal = hasChildren ? null : Number(it.rapTotalPrice ?? 0);
      const weight = hasChildren
        ? null
        : (totalContract > 0 ? (actualRapTotal / totalContract) * 100 : 0);

      return {
        it,
        hasChildren,
        actualRapTotal,
        weight,
        progressByDate,
        progressEntries,
        timing,
        maxProgressSoFar: Math.min(100, Math.max(0, sumProgress))
      };
    });

    const items = itemsData.map((data) => {
      const { it, hasChildren, actualRapTotal, weight, progressByDate, progressEntries, timing } = data;

      const rekapProgress = hasChildren ? null : timing.rekapProgress;
      const tsStartKey = timing.tsStartKey;
      const tsEndKey = timing.tsEndKey;
      const hasSchedule = timing.hasSchedule;

      const dailyBreakdown = [];
      let runningItemProgress = 0;
      for (const day of days) {
        const key = toUtcDateKey(day.date);

        const pData = hasChildren ? null : progressByDate.get(key);
        
        const progress = pData ? pData.percent : 0;
        const photoUrls = pData ? pData.photoUrls : [];
        const hasActualWork = !!(pData && (pData.percent > 0 || (pData.photoUrls || []).length > 0));

        if (!hasChildren) {
          runningItemProgress += progress;
        }
        const clampedCum = hasChildren
          ? null
          : Math.min(100, Math.max(0, runningItemProgress));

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

        dailyBreakdown.push({
          dayNumber: day.dayNumber,
          date: day.date,
          progress,
          photoUrls,
          bobot: hasChildren ? null : weight * (progress / 100),
          volume: hasChildren ? null : (progress / 100) * Number(it.volume),
          cumulativeProgress: hasChildren ? null : Math.round(clampedCum * 100) / 100,
          cumulativeBobot: hasChildren ? null : weight * (clampedCum / 100),
          inSchedule,
          hasProgress: !!pData,
          timingTag,
        });
      }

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
        rapTotalPrice: actualRapTotal,
        satuanHarga: hasChildren ? null : it.rapUnitPrice,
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
        progressSource: hasChildren ? null : it.progressSource || "NON_SUBCON",
        isSubconMapped: hasChildren ? false : Boolean(it.isSubconMapped),
        status: hasChildren ? null : statusFor(rekapProgress, timing),
        isByOwner: it.isByOwner,
        isStip: it.isStip,
      };
    });

    const dailySummary = buildDailySummary(days, items);

    res.json({
      projectId,
      startDate: project.startDate,
      readOnly: true,
      totalDays,
      days,
      dailySummary,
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
