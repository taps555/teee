"use strict";

/**
 * Duplikat project: hanya BV + RAB yang disalin (group, item, komponen,
 * breakdown, tautan BV<->RAB). Modul lain (PO, SPK, finance, survey, tugas,
 * BAST, approval, riwayat) sengaja tidak dibuat -> project baru mulai dari 0.
 */

const crypto = require("crypto");

const newId = () => crypto.randomUUID();

// Bagi baris ber-parentId menjadi level (root dulu) supaya FK induk-anak aman
// saat createMany (induk sudah ada sebelum anak).
function groupByLevel(rows) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const depthOf = (row, seen = new Set()) => {
    if (!row.parentId || !byId.has(row.parentId) || seen.has(row.id)) return 0;
    seen.add(row.id);
    return 1 + depthOf(byId.get(row.parentId), seen);
  };
  const levels = [];
  for (const row of rows) {
    const depth = depthOf(row);
    if (!levels[depth]) levels[depth] = [];
    levels[depth].push(row);
  }
  return levels.filter(Boolean);
}

async function duplicateProject(tx, sourceProjectId) {
  const src = await tx.project.findUnique({
    where: { id: sourceProjectId },
    include: {
      workCategories: true,
      rabGroups: true,
      rabItems: { include: { components: true } },
      bvItems: { include: { breakdowns: true } },
    },
  });
  if (!src) return null;

  const project = await tx.project.create({
    data: {
      name: `${src.name} (Salinan)`,
      coverImage: null,
      location: src.location,
      hspkPeriod: src.hspkPeriod,
      discipline: src.discipline,
      grade: src.grade,
      interiorGrade: src.interiorGrade,
      sipilGrade: src.sipilGrade,
      startDate: src.startDate,
      clientId: src.clientId,
      ohDefinitions: src.ohDefinitions ?? undefined,
      workCategories: {
        create: src.workCategories.map((row) => ({
          workCategoryId: row.workCategoryId,
          pricingMode: row.pricingMode,
          grade: row.grade,
          isActive: row.isActive,
        })),
      },
    },
  });

  // Akses default sama seperti buat project baru: semua user jadi anggota.
  const users = await tx.user.findMany({ select: { id: true } });
  if (users.length > 0) {
    await tx.projectMember.createMany({
      data: users.map((user) => ({ projectId: project.id, userId: user.id })),
      skipDuplicates: true,
    });
  }

  const groupMap = new Map(src.rabGroups.map((row) => [row.id, newId()]));
  const rabMap = new Map(src.rabItems.map((row) => [row.id, newId()]));
  const bvMap = new Map(src.bvItems.map((row) => [row.id, newId()]));

  // --- RAB group (induk dulu per level) ---
  for (const level of groupByLevel(src.rabGroups)) {
    await tx.rabGroup.createMany({
      data: level.map((row) => ({
        id: groupMap.get(row.id),
        projectId: project.id,
        name: row.name,
        reference: row.reference,
        order: row.order,
        parentId: row.parentId ? groupMap.get(row.parentId) ?? null : null,
      })),
    });
  }

  // --- RAB item (induk dulu per level) ---
  for (const level of groupByLevel(src.rabItems)) {
    await tx.rabItem.createMany({
      data: level.map((row) => ({
        id: rabMap.get(row.id),
        projectId: project.id,
        workCategoryId: row.workCategoryId,
        workSubCategoryId: row.workSubCategoryId,
        name: row.name,
        paymentUnit: row.paymentUnit,
        category: row.category,
        reference: row.reference,
        specification: row.specification,
        overheadPercent: row.overheadPercent,
        operationalPercent: row.operationalPercent,
        wastePercent: row.wastePercent,
        profitPercent: row.profitPercent,
        ohComponents: row.ohComponents ?? [],
        discipline: row.discipline,
        grade: row.grade,
        timeSchedule: row.timeSchedule,
        volume: row.volume,
        rapUnitPrice: row.rapUnitPrice,
        rapTotalPrice: row.rapTotalPrice,
        rabUnitPrice: row.rabUnitPrice,
        rabTotalPrice: row.rabTotalPrice,
        sourceJobTypeId: row.sourceJobTypeId,
        groupId: row.groupId ? groupMap.get(row.groupId) ?? null : null,
        isByOwner: row.isByOwner,
        isStip: row.isStip,
        isHeaderOnly: row.isHeaderOnly,
        order: row.order,
        manualPoTarget: row.manualPoTarget,
        parentId: row.parentId ? rabMap.get(row.parentId) ?? null : null,
      })),
    });
  }

  // --- komponen RAB ---
  const components = src.rabItems.flatMap((item) => item.components.map((comp) => ({
    rabItemId: rabMap.get(item.id),
    name: comp.name,
    unit: comp.unit,
    section: comp.section,
    coefficient: comp.coefficient,
    unitPrice: comp.unitPrice,
    lineTotal: comp.lineTotal,
    grade: comp.grade,
    order: comp.order,
    priceItemId: comp.priceItemId,
  })));
  for (let i = 0; i < components.length; i += 1000) {
    await tx.rabItemComponent.createMany({ data: components.slice(i, i + 1000) });
  }

  // --- BV item (induk dulu per level), tautan ke RAB/group hasil salinan ---
  for (const level of groupByLevel(src.bvItems)) {
    await tx.bvItem.createMany({
      data: level.map((row) => ({
        id: bvMap.get(row.id),
        projectId: project.id,
        workCategoryId: row.workCategoryId,
        workSubCategoryId: row.workSubCategoryId,
        groupId: row.groupId ? groupMap.get(row.groupId) ?? null : null,
        parentBvItemId: row.parentBvItemId ? bvMap.get(row.parentBvItemId) ?? null : null,
        isHeaderOnly: row.isHeaderOnly,
        sourceJobTypeId: row.sourceJobTypeId,
        name: row.name,
        keterangan: row.keterangan,
        paymentUnit: row.paymentUnit,
        disciplineLabel: row.disciplineLabel,
        totalVolume: row.totalVolume,
        ecommerceLink: row.ecommerceLink,
        linkedRabItemId: row.linkedRabItemId ? rabMap.get(row.linkedRabItemId) ?? null : null,
        linkedGroupId: row.linkedGroupId ? groupMap.get(row.linkedGroupId) ?? null : null,
        order: row.order,
      })),
    });
  }

  // --- breakdown BV ---
  const breakdowns = src.bvItems.flatMap((item) => item.breakdowns.map((row) => ({
    bvItemId: bvMap.get(item.id),
    keterangan: row.keterangan,
    panjang: row.panjang,
    isPChecked: row.isPChecked,
    lebar: row.lebar,
    isLChecked: row.isLChecked,
    tinggi: row.tinggi,
    isTChecked: row.isTChecked,
    luas: row.luas,
    isLuasChecked: row.isLuasChecked,
    keliling: row.keliling,
    isKelChecked: row.isKelChecked,
    diameter: row.diameter,
    berat: row.berat,
    isBeratChecked: row.isBeratChecked,
    jumlahSisi: row.jumlahSisi,
    jumlahBh: row.jumlahBh,
    waste: row.waste,
    subTotal: row.subTotal,
    order: row.order,
  })));
  for (let i = 0; i < breakdowns.length; i += 1000) {
    await tx.bvBreakdown.createMany({ data: breakdowns.slice(i, i + 1000) });
  }

  return {
    project,
    summary: {
      rabGroups: src.rabGroups.length,
      rabItems: src.rabItems.length,
      rabComponents: components.length,
      bvItems: src.bvItems.length,
      bvBreakdowns: breakdowns.length,
    },
  };
}

module.exports = { duplicateProject };
