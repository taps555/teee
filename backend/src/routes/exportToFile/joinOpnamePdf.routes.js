"use strict";
const express = require("express");
const router = express.Router();
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();
const { buildWorkCategoryItemWhere } = require("../../services/bvCalculationService");
const {
  getJakartaTodayKey,
  computeItemScheduleTiming,
  statusForProgress,
  formatStatusWithTiming,
} = require("../../services/scheduleStatusHelper");
const {
  loadEffectiveProgressContext,
  resolveEffectiveDailyProgress,
} = require("../../services/effectiveProgressService");
const {
  fmtDate,
  streamJoinOpnamePdf,
} = require("../../services/joinOpnamePdfService");
const {
  createPdfPreviewTicket,
  renderPdfToBuffer,
} = require("../../services/pdfPreviewStore");

function statusFor(rekapPercent) {
  return statusForProgress(rekapPercent);
}

router.get("/:projectId/join-opname/export/pdf", async (req, res) => {
  try {
    const { projectId } = req.params;
    const { discipline, workCategoryId, workSubCategoryId, date, type = "daily", previewTicket } = req.query;

    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) return res.status(404).send("Project not found");

    let itemWhere = {};
    let activeCategoryCode = null;
    if (workCategoryId) {
      const config = await prisma.projectWorkCategory.findUnique({
        where: { projectId_workCategoryId: { projectId, workCategoryId } },
        include: { workCategory: true },
      });
      if (config && config.isActive && config.workCategory?.isActive) {
        activeCategoryCode = config.workCategory.code || null;
        itemWhere = buildWorkCategoryItemWhere({ workCategoryId, categoryCode: config.workCategory.code });
      }
    } else if (discipline && discipline !== 'General') {
      activeCategoryCode = discipline;
      itemWhere = buildWorkCategoryItemWhere({ categoryCode: discipline });
    }

    const targetDate = date ? new Date(date) : new Date();

    const groups = await prisma.rabGroup.findMany({
      where: { projectId, parentId: null },
      include: {
        items: {
          where: Object.keys(itemWhere).length > 0 ? itemWhere : undefined,
          include: { dailyProgress: true, timeSchedule: true, bvItem: { select: { id: true, parentBvItemId: true } }, workCategory: true, workSubCategory: true },
          orderBy: { order: "asc" }
        },
        children: {
          include: {
            items: {
              where: Object.keys(itemWhere).length > 0 ? itemWhere : undefined,
              include: { dailyProgress: true, timeSchedule: true, bvItem: { select: { id: true, parentBvItemId: true } }, workCategory: true, workSubCategory: true },
              orderBy: { order: "asc" }
            }
          },
          orderBy: { order: "asc" }
        }
      },
      orderBy: { order: "asc" }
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
        bvItem: { select: { id: true, parentBvItemId: true } },
        workCategory: true,
        workSubCategory: true,
      },
      orderBy: { order: "asc" },
    });

    let rabItems = [];
    groups.forEach((group) => {
      rabItems.push(...group.items.map((it) => ({ ...it, groupName: group.name.toUpperCase() })));
      (group.children || []).forEach((sub) => {
        rabItems.push(...sub.items.map((it) => ({ ...it, groupName: sub.name })));
      });
    });
    rabItems.push(...ungroupedItems.map((it) => ({ ...it, groupName: "Tanpa Group" })));

    let targetSubCategory = null;
    if (workSubCategoryId) {
      targetSubCategory = await prisma.workSubCategory.findUnique({
        where: { id: workSubCategoryId }
      });
      const matchingChildItems = rabItems.filter(
        (it) => it.workSubCategoryId === workSubCategoryId,
      );
      const matchingParentBvItemIds = new Set(
        matchingChildItems.map((it) => it.bvItem?.parentBvItemId).filter(Boolean),
      );
      const matchingParentRabItemIds = new Set(
        matchingChildItems.map((it) => it.parentId).filter(Boolean),
      );

      rabItems = rabItems.filter((it) => {
        if (it.workSubCategoryId === workSubCategoryId) return true;
        if (matchingParentBvItemIds.has(it.bvItem?.id)) return true;
        if (matchingParentRabItemIds.has(it.id)) return true;
        return false;
      });
    }

    const effectiveCtx = await loadEffectiveProgressContext(prisma, [projectId]);
    for (const it of rabItems) {
      const eff = resolveEffectiveDailyProgress(
        effectiveCtx,
        projectId,
        it.id,
        it.dailyProgress,
      );
      it.dailyProgress = eff.entries;
    }

    const parentIds = new Set();
    const parentRabItemIds = new Set();
    rabItems.forEach((it) => {
      if (it.bvItem?.parentBvItemId) parentIds.add(it.bvItem.parentBvItemId);
      if (it.parentId) parentRabItemIds.add(it.parentId);
    });
    const isParentWithChildren = (it) =>
      parentIds.has(it.bvItem?.id) || parentRabItemIds.has(it.id);

    const totalContract = rabItems.reduce((sum, it) => {
      if (isParentWithChildren(it)) return sum;
      return sum + Number(it.rapTotalPrice ?? 0);
    }, 0);

    const projectStartDate = project.startDate ? new Date(project.startDate) : targetDate;
    projectStartDate.setHours(0,0,0,0);
    const targetTime = targetDate.getTime();
    const diffTime = Math.abs(targetTime - projectStartDate.getTime());
    const targetDayNumber = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

    // Build Categories
    const categories = [];
    const todayKey = getJakartaTodayKey();

    // Helper to get item data for a specific date range
    const getItemsForDateRange = (startDate, endDate) => {
      const items = [];
      const sStr = new Date(startDate.getTime() - startDate.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const eStr = new Date(endDate.getTime() - endDate.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

      const processed = rabItems.map(it => {
        const hasChildren = isParentWithChildren(it);
        const actualRapTotal = hasChildren ? 0 : Number(it.rapTotalPrice ?? 0);
        const weight = !hasChildren && totalContract > 0 ? (actualRapTotal / totalContract) * 100 : 0;

        const timing = computeItemScheduleTiming({
          timeSchedule: it.timeSchedule,
          dailyProgress: it.dailyProgress,
          hasChildren,
          referenceDateKey: todayKey,
        });
        
        let progNow = 0;
        let photos = [];
        let hasActivity = false;

        if (!hasChildren) {
          (it.dailyProgress || []).forEach(p => {
            const pStr = new Date(p.date).toISOString().slice(0, 10);
            const pVal = Number(p.progressPercent);
            if (pStr >= sStr && pStr <= eStr) {
               hasActivity = true;
               progNow += pVal;
               if (p.photoUrls && p.photoUrls.length > 0) {
                 photos = photos.concat(p.photoUrls);
               }
            }
          });
        }
        
        return {
          it,
          hasChildren,
          actualRapTotal,
          weight,
          maxProgressSoFar: hasChildren ? 0 : timing.rekapProgress,
          timing,
          progNow,
          photos,
          hasActivity,
        };
      });

      processed.forEach(data => {
        const rekapProgress = data.hasChildren ? null : Math.min(100, data.maxProgressSoFar);
        const progNow = data.hasChildren ? null : data.progNow;
        const volNow = data.hasChildren ? null : (data.progNow / 100) * Number(data.it.volume);
        const status = data.hasChildren
          ? null
          : formatStatusWithTiming(statusFor(rekapProgress), data.timing);

        if (data.hasActivity || data.hasChildren) {
          items.push({
            id: data.it.bvItem?.id || data.it.id,
            rabItemId: data.it.id,
            parentBvItemId: data.it.bvItem?.parentBvItemId,
            parentId: data.it.parentId,
            name: data.it.name,
            volNow,
            weight: data.hasChildren ? null : data.weight,
            progNow,
            rekapProgress,
            status,
            photos: data.hasChildren ? [] : data.photos,
            hasChildren: data.hasChildren,
            isChild: !!(data.it.bvItem?.parentBvItemId || data.it.parentId),
            groupName: data.it.groupName
          });
        }
      });

      return items.filter(it => {
         if (!it.hasChildren) return true;
         return items.some(child => child.isChild && (child.parentBvItemId === it.id || child.parentId === it.rabItemId));
      });
    };

    if (type === "daily") {
      const s = new Date(targetDate); s.setHours(0,0,0,0);
      const items = getItemsForDateRange(s, s);
      categories.push({ name: `HARI ${targetDayNumber} - ${fmtDate(s)}`, items });
    } else if (type === "weekly") {
      const weekNum = Math.ceil(targetDayNumber / 7);
      const startDay = (weekNum - 1) * 7;
      for (let i = 0; i < 7; i++) {
        const currentD = new Date(projectStartDate);
        currentD.setDate(currentD.getDate() + startDay + i);
        currentD.setHours(0,0,0,0);
        const items = getItemsForDateRange(currentD, currentD);
        categories.push({ name: `HARI ${startDay + i + 1} - ${fmtDate(currentD)}`, items });
      }
    } else if (type === "monthly") {
      const targetMonth = targetDate.getMonth();
      const targetYear = targetDate.getFullYear();
      let weekCounter = 1;
      let d = new Date(targetYear, targetMonth, 1);
      
      while (d.getMonth() === targetMonth) {
        const startOfWeek = new Date(d);
        let endOfWeek = new Date(d);
        endOfWeek.setDate(endOfWeek.getDate() + 6);
        
        // If endOfWeek overflows to next month, cap it
        if (endOfWeek.getMonth() !== targetMonth) {
           endOfWeek = new Date(targetYear, targetMonth + 1, 0);
        }

        const items = getItemsForDateRange(startOfWeek, endOfWeek);
        categories.push({ name: `MINGGU ${weekCounter} (${fmtDate(startOfWeek)} - ${fmtDate(endOfWeek)})`, items });
        
        d.setDate(endOfWeek.getDate() + 1);
        weekCounter++;
      }
    } else if (type === "overall") {
      // Get max end date of the project
      let maxDate = projectStartDate;
      rabItems.forEach(it => {
        (it.dailyProgress || []).forEach(p => {
          const pd = new Date(p.date);
          if (pd > maxDate) maxDate = pd;
        });
      });
      const totalDays = Math.ceil((maxDate.getTime() - projectStartDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      const totalWeeks = Math.ceil(totalDays / 7);
      
      for (let i = 0; i < totalWeeks; i++) {
        const startOfWeek = new Date(projectStartDate);
        startOfWeek.setDate(startOfWeek.getDate() + i * 7);
        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(endOfWeek.getDate() + 6);
        
        const items = getItemsForDateRange(startOfWeek, endOfWeek);
        categories.push({ name: `MINGGU ${i + 1} (${fmtDate(startOfWeek)} - ${fmtDate(endOfWeek)})`, items });
      }
    }

    const titleType = { "daily": "HARIAN", "weekly": "MINGGUAN", "monthly": "BULANAN", "overall": "KESELURUHAN" }[type] || "HARIAN";
    const catTitle = activeCategoryCode ? ` - ${String(activeCategoryCode).toUpperCase()}` : "";
    const subTitle = targetSubCategory ? ` (${targetSubCategory.code.toUpperCase()})` : "";
    const fullTitle = `LAPORAN JOIN OPNAME - ${titleType}${catTitle}${subTitle}`;
    const safeProjectName = (project.name || "Project").replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "") || "Project";
    const discPart = activeCategoryCode ? `_${String(activeCategoryCode).replace(/[^a-z0-9]+/gi, "_").toUpperCase()}` : "";
    const subFilePart = targetSubCategory ? `_${targetSubCategory.code.replace(/[^a-z0-9]+/gi, "_").toUpperCase()}` : "";
    const datePart = `${String(targetDate.getDate()).padStart(2, "0")}-${String(targetDate.getMonth() + 1).padStart(2, "0")}-${targetDate.getFullYear()}`;
    const fileName = `Join_Opname_${safeProjectName}${discPart}${subFilePart}_${titleType}_${datePart}.pdf`;

    if (previewTicket === "1" || previewTicket === "true") {
      const buffer = await renderPdfToBuffer((out) =>
        streamJoinOpnamePdf({ project, targetDate, fullTitle, categories, documentTitle: fileName }, out),
      );
      const { ticket, fileName: safeName, previewUrl } = createPdfPreviewTicket({ buffer, fileName });
      return res.json({ ticket, fileName: safeName, previewUrl });
    }

    res.setHeader("Content-disposition", `inline; filename="${fileName}"`);
    res.setHeader("Content-type", "application/pdf");

    streamJoinOpnamePdf({ project, targetDate, fullTitle, categories, documentTitle: fileName }, res);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.status(500).json({ error: error.message });
  }
});

module.exports = router;
