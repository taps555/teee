"use strict";

const prisma = require("../lib/prisma");
const {
  loadEffectiveProgressContext,
  resolveEffectiveDailyProgress,
} = require("./effectiveProgressService");

/**
 * Menghitung akumulasi progres proyek berbasis bobot kontrak (Join Opname).
 * Rumus:
 *   Total Kontrak = Sum(Nilai Item Leaf)
 *   Bobot Item (%) = (Nilai Item Leaf / Total Kontrak) * 100
 *   Progres Item (%) = Sum(DailyProgress item) [maks 100%]
 *   Kontribusi Progres = Bobot Item * (Progres Item / 100)
 *   Total Progres Proyek (%) = Sum(Kontribusi Progres) [maks 100%]
 *
 * @param {string[]} projectIds - Array ID proyek yang akan dihitung
 * @returns {Promise<Map<string, { progress: number, phase: string }>>}
 */
async function getProjectsProgressMap(projectIds) {
  const result = new Map();
  if (!projectIds || projectIds.length === 0) return result;

  const rabItems = await prisma.rabItem.findMany({
    where: { projectId: { in: projectIds } },
    select: {
      id: true,
      projectId: true,
      parentId: true,
      rapTotalPrice: true,
      rabTotalPrice: true,
      isHeaderOnly: true,
      bvItem: {
        select: {
          id: true,
          parentBvItemId: true,
        },
      },
      dailyProgress: {
        select: {
          progressPercent: true,
        },
      },
    },
  });

  // Kelompokkan per projectId
  const itemsByProject = new Map();
  for (const it of rabItems) {
    if (!itemsByProject.has(it.projectId)) {
      itemsByProject.set(it.projectId, []);
    }
    itemsByProject.get(it.projectId).push(it);
  }

  const effectiveCtx = await loadEffectiveProgressContext(prisma, projectIds);

  for (const projectId of projectIds) {
    const items = itemsByProject.get(projectId) || [];
    if (items.length === 0) {
      result.set(projectId, { progress: 0, phase: "PLANNING", rabTotal: 0 });
      continue;
    }

    const bvParentIds = new Set(
      items.map((it) => it.bvItem?.parentBvItemId).filter(Boolean)
    );
    const rabParentIds = new Set(
      items.map((it) => it.parentId).filter(Boolean)
    );

    // Ambil item leaf (bukan parent BV/RAB dan bukan header only)
    const leafItems = items.filter(
      (it) =>
        !bvParentIds.has(it.bvItem?.id) &&
        !rabParentIds.has(it.id) &&
        !it.isHeaderOnly
    );

    const rabTotalRaw = leafItems.reduce(
      (sum, it) => sum + Math.max(0, Number(it.rabTotalPrice || 0)),
      0
    );
    const rabTotal = Math.round(rabTotalRaw * 100) / 100;

    const totalContract = leafItems.reduce(
      (sum, it) =>
        sum + Math.max(0, Number(it.rapTotalPrice || it.rabTotalPrice || 0)),
      0
    );

    let progressSum = 0;
    if (totalContract > 0) {
      for (const it of leafItems) {
        const itemVal = Math.max(
          0,
          Number(it.rapTotalPrice || it.rabTotalPrice || 0)
        );
        if (itemVal <= 0) continue;

        const eff = resolveEffectiveDailyProgress(
          effectiveCtx,
          projectId,
          it.id,
          it.dailyProgress,
        );
        const sumProg = (eff.entries || []).reduce(
          (s, dp) => s + Number(dp.progressPercent || 0),
          0
        );
        const rekapProgress = Math.min(100, Math.max(0, sumProg));
        progressSum += (itemVal / totalContract) * rekapProgress;
      }
    }

    const progressPercent = Math.min(
      100,
      Math.max(0, Math.round(progressSum * 100) / 100)
    );

    // Tentukan tahap proyek jika belum ada:
    // Jika progres > 0 -> CONSTRUCTION, jika 0 -> PLANNING
    const computedPhase = progressPercent > 0 ? "CONSTRUCTION" : "PLANNING";

    result.set(projectId, {
      progress: progressPercent,
      phase: computedPhase,
      rabTotal,
    });
  }

  return result;
}

/**
 * Pasang properti progress, phase, dan (opsional) rabTotal pada objek proyek tunggal atau list proyek.
 *
 * @param {Object|Object[]} data - Project object atau array of Project
 * @param {{ includeRabTotal?: boolean }} [options]
 * @returns {Promise<Object|Object[]>}
 */
async function attachProjectProgress(data, options = {}) {
  if (!data) return data;
  const isArray = Array.isArray(data);
  const projects = isArray ? data : [data];
  if (projects.length === 0) return data;

  const projectIds = projects.map((p) => p.id).filter(Boolean);
  const progressMap = await getProjectsProgressMap(projectIds);
  const includeRabTotal = Boolean(options?.includeRabTotal);

  const mapped = projects.map((p) => {
    const info = progressMap.get(p.id) || {
      progress: 0,
      phase: "PLANNING",
      rabTotal: 0,
    };
    const next = {
      ...p,
      progress: p.progress !== undefined ? p.progress : info.progress,
      phase: p.phase || info.phase,
    };
    if (includeRabTotal) {
      next.rabTotal = p.rabTotal !== undefined ? p.rabTotal : info.rabTotal;
    }
    return next;
  });

  return isArray ? mapped : mapped[0];
}

module.exports = {
  getProjectsProgressMap,
  attachProjectProgress,
};

