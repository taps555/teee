"use strict";

const MANUAL_PO_TARGETS = Object.freeze({
  MATERIAL: "MATERIAL",
  JASA: "JASA",
});

const VALID_MANUAL_PO_TARGET_SET = new Set(Object.values(MANUAL_PO_TARGETS));
const JASA_CATEGORIES = new Set(["UPAH", "JASA"]);

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function buildNodePath(node, nameKey = "name") {
  const names = [];
  let cur = node;
  while (cur) {
    names.unshift(cur[nameKey]);
    cur = cur.parent || null;
  }
  return names.join(" ▸ ");
}

function formatScheduleDate(date) {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = String(date.getFullYear()).slice(-2);
  return `${day}/${month}/${year}`;
}

function formatScheduleRange(timeSchedule) {
  const startDate = timeSchedule?.startDate ? new Date(timeSchedule.startDate) : null;
  const endDate = timeSchedule?.endDate ? new Date(timeSchedule.endDate) : null;
  if (
    startDate &&
    endDate &&
    !Number.isNaN(startDate.getTime()) &&
    !Number.isNaN(endDate.getTime())
  ) {
    return startDate.getTime() === endDate.getTime()
      ? formatScheduleDate(startDate)
      : `${formatScheduleDate(startDate)} - ${formatScheduleDate(endDate)}`;
  }
  return null;
}

function normalizeManualPoTarget(value) {
  if (value === undefined || value === null || value === "") return null;
  const normalized = String(value).trim().toUpperCase();
  if (!VALID_MANUAL_PO_TARGET_SET.has(normalized)) {
    const error = new TypeError(
      'Pilihan target PO harus "MATERIAL" (PO Material) atau "JASA" (PO Jasa).',
    );
    error.statusCode = 400;
    throw error;
  }
  return normalized;
}

function isJasaCategoryString(category) {
  if (typeof category !== "string") return false;
  return JASA_CATEGORIES.has(category.trim().toUpperCase());
}

/**
 * Tentukan target PO untuk item RAB non-komponen (input manual / legacy):
 * - Item header, By Owner, Stip, atau ber-komponen -> null
 * - manualPoTarget eksplisit -> pakai nilai tersebut
 * - Legacy manual (manualPoTarget === null):
 *   category UPAH/JASA -> JASA, selainnya default ke MATERIAL.
 */
function resolveItemManualPoTarget(item) {
  if (!item) return null;
  if (item.isHeaderOnly || item.isByOwner || item.isStip) return null;
  if (
    (Array.isArray(item.components) && item.components.length > 0) ||
    Number(item.componentCount || 0) > 0 ||
    (Array.isArray(item.children) && item.children.length > 0)
  ) {
    return null;
  }
  if (item.manualPoTarget === MANUAL_PO_TARGETS.JASA) {
    return MANUAL_PO_TARGETS.JASA;
  }
  if (item.manualPoTarget === MANUAL_PO_TARGETS.MATERIAL) {
    return MANUAL_PO_TARGETS.MATERIAL;
  }
  return isJasaCategoryString(item.category)
    ? MANUAL_PO_TARGETS.JASA
    : MANUAL_PO_TARGETS.MATERIAL;
}

async function assertProjectRabUnlockedForEdit(db, projectId) {
  if (!projectId || !db?.project?.findUnique) return null;
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { id: true, rabStatus: true },
  });
  if (!project) return null;
  if (project.rabStatus === "LOCKED") {
    const error = new Error(
      "RAB sedang terkunci karena sudah dikirim ke Finance. Klik Batal Kirim Finance terlebih dahulu sebelum mengedit.",
    );
    error.statusCode = 409;
    throw error;
  }
  return project;
}

function addLockEntry(lockMap, rabItemId, { poNumber, spkNumber } = {}) {
  if (!rabItemId) return;
  if (!lockMap.has(rabItemId)) {
    lockMap.set(rabItemId, {
      poNumbers: new Set(),
      spkNumbers: new Set(),
    });
  }
  const entry = lockMap.get(rabItemId);
  if (poNumber) entry.poNumbers.add(poNumber);
  if (spkNumber) entry.spkNumbers.add(spkNumber);
}

/**
 * Cari kunci PO aktif (status != REJECTED) dan SPK Subcon aktif (status != DIBATALKAN)
 * untuk sekumpulan RabItem.
 */
async function findActivePoLocksForRabItems(db, projectId, rabItemIds = []) {
  const lockMap = new Map();
  const uniqueIds = [...new Set((rabItemIds || []).filter(Boolean))];
  if (!projectId || uniqueIds.length === 0) return lockMap;

  const idSet = new Set(uniqueIds);
  const directPoItemIdToRabId = new Map();

  if (db?.purchaseOrderItem?.findMany) {
    const activePoItems = await db.purchaseOrderItem.findMany({
      where: {
        purchaseOrder: {
          projectId,
          status: { not: "REJECTED" },
        },
      },
      select: {
        id: true,
        rabItemId: true,
        description: true,
        purchaseOrder: {
          select: { id: true, poNumber: true, status: true, kategoriPO: true },
        },
        materialRequest: {
          select: {
            id: true,
            rabItemId: true,
            itemName: true,
            jobName: true,
            groupName: true,
          },
        },
      },
    });

    const unresolvedLegacyPoItems = [];
    for (const poItem of activePoItems) {
      const poNumber = poItem.purchaseOrder?.poNumber || "Draft PO";
      if (poItem.rabItemId && idSet.has(poItem.rabItemId)) {
        addLockEntry(lockMap, poItem.rabItemId, { poNumber });
        directPoItemIdToRabId.set(poItem.id, poItem.rabItemId);
        continue;
      }
      if (poItem.materialRequest?.rabItemId && idSet.has(poItem.materialRequest.rabItemId)) {
        addLockEntry(lockMap, poItem.materialRequest.rabItemId, { poNumber });
        directPoItemIdToRabId.set(poItem.id, poItem.materialRequest.rabItemId);
        continue;
      }
      if (poItem.materialRequest && !poItem.materialRequest.rabItemId) {
        unresolvedLegacyPoItems.push(poItem);
      }
    }

    // Fallback untuk MaterialRequestItem lama yang belum memiliki rabItemId.
    if (unresolvedLegacyPoItems.length > 0 && db?.rabItem?.findMany) {
      const rabItems = await db.rabItem.findMany({
        where: { id: { in: uniqueIds }, projectId },
        select: {
          id: true,
          name: true,
          group: { select: { name: true, parent: { select: { name: true } } } },
          parent: { select: { name: true, parent: { select: { name: true } } } },
          components: { select: { name: true, section: true } },
        },
      });
      for (const rab of rabItems) {
        const groupName = rab.group ? buildNodePath(rab.group) : "Lainnya";
        const jobName = rab.parent ? buildNodePath(rab.parent) : rab.name;
        const normGroup = normalizeText(groupName);
        const normJob = normalizeText(jobName);
        const normItemName = normalizeText(rab.name);
        const compNames = new Set(
          (rab.components || [])
            .filter((c) => c.section !== "UPAH")
            .map((c) => normalizeText(c.name)),
        );

        for (const poItem of unresolvedLegacyPoItems) {
          const mr = poItem.materialRequest;
          if (normalizeText(mr.groupName) !== normGroup || normalizeText(mr.jobName) !== normJob) {
            continue;
          }
          const mrName = normalizeText(mr.itemName);
          if (mrName === normItemName || compNames.has(mrName)) {
            addLockEntry(lockMap, rab.id, {
              poNumber: poItem.purchaseOrder?.poNumber || "Draft PO",
            });
          }
        }
      }
    }
  }

  if (db?.spkContract?.findMany) {
    const subconContracts = await db.spkContract.findMany({
      where: {
        projectId,
        type: "SUBCON",
        status: { not: "DIBATALKAN" },
      },
      select: {
        id: true,
        spkNumber: true,
        status: true,
        snapshot: true,
      },
    });

    for (const contract of subconContracts) {
      const scopes = Array.isArray(contract.snapshot?.workScope)
        ? contract.snapshot.workScope
        : [];
      for (const scope of scopes) {
        const matchedRabId =
          (scope?.rabItemId && idSet.has(scope.rabItemId) ? scope.rabItemId : null) ||
          (scope?.poJasaItemId ? directPoItemIdToRabId.get(scope.poJasaItemId) : null);
        if (matchedRabId) {
          addLockEntry(lockMap, matchedRabId, {
            spkNumber: contract.spkNumber || "SPK Subcon",
          });
        }
      }
    }
  }

  const serialized = new Map();
  for (const [rabItemId, entry] of lockMap.entries()) {
    serialized.set(rabItemId, {
      poNumbers: [...entry.poNumbers],
      spkNumbers: [...entry.spkNumbers],
    });
  }
  return serialized;
}

async function assertRabItemsNotLockedByActivePo(db, projectId, rabItems = []) {
  const items = Array.isArray(rabItems) ? rabItems : [rabItems];
  const ids = items.map((it) => it?.id).filter(Boolean);
  if (ids.length === 0) return;
  const locks = await findActivePoLocksForRabItems(db, projectId, ids);
  if (locks.size === 0) return;

  for (const it of items) {
    const lock = locks.get(it.id);
    if (!lock) continue;
    const refs = [...lock.poNumbers, ...lock.spkNumbers].join(", ");
    const error = new Error(
      `Item "${it.name || it.id}" tidak dapat diubah atau dihapus karena sudah memiliki PO/SPK aktif (${refs}). Tolak atau batalkan PO/SPK terkait terlebih dahulu.`,
    );
    error.statusCode = 409;
    error.activePoNumbers = lock.poNumbers;
    error.activeSpkNumbers = lock.spkNumbers;
    throw error;
  }
}

/**
 * Susun daftar MaterialRequestItem dari RabItem saat Kirim ke Finance (sync-finance):
 * - Header, By Owner, Stip dilewati.
 * - Item ber-komponen: komponen BAHAN & ALAT dikirim; UPAH dilewati (masuk PO Jasa).
 *   Item yang semua komponennya UPAH tidak jatuh ke fallback manual.
 * - Item input manual (tanpa komponen):
 *   - manualPoTarget === JASA (atau legacy category UPAH/JASA) -> tidak masuk MaterialRequest (masuk PO Jasa).
 *   - selainnya -> masuk MaterialRequestItem memakai rapUnitPrice (modal).
 */
function buildFinanceSyncItems(project, { catatan = null } = {}) {
  const requestItemsData = [];
  const rabItems = Array.isArray(project?.rabItems) ? project.rabItems : [];

  for (const rabItem of rabItems) {
    const isHeaderBv =
      Boolean(rabItem.isHeaderOnly) ||
      (Array.isArray(rabItem.children) && rabItem.children.length > 0);
    if (isHeaderBv) continue;
    if (rabItem.isByOwner || rabItem.isStip) continue;

    const groupName = rabItem.group ? buildNodePath(rabItem.group) : "Lainnya";
    const jobName = rabItem.parent ? buildNodePath(rabItem.parent) : rabItem.name;
    const jobDiscipline = project?.discipline || null;
    const jobVolume = Number(rabItem.volume || 0);
    const scheduleStr = formatScheduleRange(rabItem.timeSchedule);

    const components = Array.isArray(rabItem.components) ? rabItem.components : [];
    if (components.length > 0) {
      for (const comp of components) {
        if (comp.section === "UPAH") continue;

        const itemVolume = Number((Number(comp.coefficient || 0) * jobVolume).toFixed(4));
        const pricePerUnit = Number(comp.unitPrice || 0);
        requestItemsData.push({
          rabItemId: rabItem.id,
          itemName: comp.name,
          unit: comp.unit,
          discipline: jobDiscipline,
          category: comp.section || "BAHAN",
          groupName,
          jobName,
          volumePekerjaan: jobVolume,
          estimatedVolume: itemVolume,
          pricePerUnit,
          totalPrice: itemVolume * pricePerUnit,
          scheduleRange: scheduleStr,
          catatanPerencana: catatan || null,
        });
      }
      continue;
    }

    const target = resolveItemManualPoTarget(rabItem);
    if (target === MANUAL_PO_TARGETS.JASA) {
      continue;
    }

    const rapUnit = Number(rabItem.rapUnitPrice || 0);
    const hargaPolos = rapUnit > 0 ? rapUnit : Number(rabItem.rabUnitPrice || 0);
    requestItemsData.push({
      rabItemId: rabItem.id,
      itemName: rabItem.name,
      unit: rabItem.paymentUnit || "-",
      discipline: jobDiscipline,
      category: "MATERIAL",
      groupName,
      jobName,
      volumePekerjaan: jobVolume,
      estimatedVolume: jobVolume,
      pricePerUnit: hargaPolos,
      totalPrice: jobVolume * hargaPolos,
      scheduleRange: scheduleStr,
      catatanPerencana: catatan || null,
    });
  }

  return requestItemsData;
}

function buildClassificationMeta(it) {
  const hasParent = Boolean(it.parent);
  const parentObj = hasParent ? it.parent : it;
  const parentWorkCat = parentObj.workCategory || parentObj.bvItem?.workCategory;
  const parentWorkSubCat = hasParent
    ? it.parent.workSubCategory || it.parent.bvItem?.workSubCategory
    : null;
  const parentDiscipline = parentObj.discipline;

  const itemWorkCat = it.workCategory || it.bvItem?.workCategory || parentWorkCat;
  const itemWorkSubCat = it.workSubCategory || it.bvItem?.workSubCategory;
  const itemDiscipline = it.discipline || parentDiscipline;

  return {
    isParent: !hasParent,
    parentWorkCategoryCode: parentWorkCat ? parentWorkCat.code : parentDiscipline || null,
    parentWorkCategoryName: parentWorkCat ? parentWorkCat.name : null,
    parentWorkSubCategoryCode: parentWorkSubCat ? parentWorkSubCat.code : null,
    parentWorkSubCategoryName: parentWorkSubCat ? parentWorkSubCat.name : null,
    workCategoryCode: itemWorkCat ? itemWorkCat.code : itemDiscipline || null,
    workCategoryName: itemWorkCat ? itemWorkCat.name : null,
    workSubCategoryCode: itemWorkSubCat ? itemWorkSubCat.code : null,
    workSubCategoryName: itemWorkSubCat ? itemWorkSubCat.name : null,
  };
}

/**
 * Susun daftar item RAP Plan untuk PO Jasa dari RabItem (manual JASA / legacy category UPAH|JASA)
 * dan RabItemComponent (section UPAH). Item By Owner / Stip selalu dilewati.
 */
function buildPoJasaRapPlanItems(rabItems = [], rabItemComps = []) {
  const resultItems = [];
  for (const it of rabItems) {
    if (it.isHeaderOnly || it.isByOwner || it.isStip) continue;
    if (it.manualPoTarget === MANUAL_PO_TARGETS.MATERIAL) continue;

    const rapQty = Number(it.volume || 0);
    const rapUnitPrice = Number(it.rapUnitPrice || 0);
    const rapPrice = rapUnitPrice > 0 ? rapUnitPrice : Number(it.rabUnitPrice || 0);
    const rapTotal = rapQty * rapPrice;
    const overUnderNotes = [];
    if (!rapQty || rapQty <= 0) overUnderNotes.push("Volume RAP belum terisi");
    if (!rapPrice || rapPrice <= 0) overUnderNotes.push("Harga RAP belum terisi");

    resultItems.push({
      uniqueId: `item_${it.id}`,
      rabItemId: it.id,
      itemName: it.name,
      unit: it.paymentUnit || "-",
      rapQty,
      rapPrice,
      rapTotal,
      groupName: it.group?.name || null,
      jobName: it.parent?.name || it.name,
      ...buildClassificationMeta(it),
      notes: overUnderNotes.join("; ") || null,
    });
  }

  const resultComps = [];
  for (const comp of rabItemComps) {
    const it = comp.rabItem;
    if (!it || it.isHeaderOnly || it.isByOwner || it.isStip) continue;

    const rapQty = Number(comp.coefficient || 0) * Number(it.volume || 0);
    const rapPrice = Number(comp.unitPrice || 0);
    const rapTotal = rapQty * rapPrice;
    const overUnderNotes = [];
    if (!rapQty || rapQty <= 0) overUnderNotes.push("Volume RAP belum terisi");
    if (!rapPrice || rapPrice <= 0) overUnderNotes.push("Harga RAP belum terisi");

    resultComps.push({
      uniqueId: `comp_${comp.id}`,
      rabItemId: it.id,
      itemName: `${comp.name} (${it.name})`,
      unit: comp.unit || "-",
      rapQty,
      rapPrice,
      rapTotal,
      groupName: it.group?.name || null,
      jobName: it.parent?.name || it.name,
      ...buildClassificationMeta(it),
      isParent: false,
      notes: overUnderNotes.join("; ") || null,
    });
  }

  return [...resultItems, ...resultComps];
}

/**
 * Susun daftar baris pekerjaan untuk mode PO Per Baris (Borongan: Jasa + Material).
 * Mengambil seluruh RabItem leaf (bukan header/By Owner/Stip) dengan Total RAP baris utuh
 * dan daftar komponen ter-bundling (tanpa harga komponen untuk transparansi verifikasi).
 */
function buildPoBoronganRapPlanItems(rabItems = []) {
  const sectionRank = { BAHAN: 0, ALAT: 1, UPAH: 2 };
  const result = [];

  for (const it of rabItems) {
    if (!it || it.isHeaderOnly || it.isByOwner || it.isStip) continue;
    if (Array.isArray(it.children) && it.children.length > 0) continue;

    const rapQty = Number(it.volume || 0);
    const rapUnitPrice = Number(it.rapUnitPrice || 0);
    const rapPrice = rapUnitPrice > 0 ? rapUnitPrice : Number(it.rabUnitPrice || 0);
    const rapTotalRaw = Number(it.rapTotalPrice || 0);
    const rapTotal = rapTotalRaw > 0 ? rapTotalRaw : rapQty * rapPrice;

    const components = Array.isArray(it.components) ? it.components : [];
    const bundledComponents = [...components]
      .sort((a, b) => (sectionRank[a.section] ?? 9) - (sectionRank[b.section] ?? 9))
      .map((c) => ({
        name: c.name,
        unit: c.unit || "-",
        section: c.section,
        qty: Number((Number(c.coefficient || 0) * rapQty).toFixed(4)),
      }));

    const materialCount = bundledComponents.filter((c) => c.section !== "UPAH").length;
    const upahCount = bundledComponents.filter((c) => c.section === "UPAH").length;

    const notes = [];
    if (!rapQty || rapQty <= 0) notes.push("Volume RAP belum terisi");
    if (!rapTotal || rapTotal <= 0) notes.push("Harga RAP belum terisi");

    result.push({
      uniqueId: `baris_${it.id}`,
      rabItemId: it.id,
      isBoronganRow: true,
      itemName: it.name,
      unit: it.paymentUnit || "-",
      rapQty,
      rapPrice,
      rapTotal,
      groupName: it.group ? buildNodePath(it.group) : null,
      jobName: it.parent ? buildNodePath(it.parent) : it.name,
      ...buildClassificationMeta(it),
      bundledComponents,
      materialCount,
      upahCount,
      notes: notes.join("; ") || null,
    });
  }

  return result;
}

/**
 * Cari seluruh RabItem yang sedang dikunci oleh PO Borongan aktif (status != REJECTED, isRejected = false).
 * Mengembalikan Map<rabItemId, { poId, poNumber, poStatus, jasaName, poItemId }>.
 */
async function findActiveBoronganRabItemMap(db, projectId = null, { excludePoId = null } = {}) {
  const map = new Map();
  if (!db?.purchaseOrderItem?.findMany) return map;

  const rows = await db.purchaseOrderItem.findMany({
    where: {
      isRejected: false,
      rabItemId: { not: null },
      OR: [{ isBorongan: true }, { purchaseOrder: { isBorongan: true } }],
      purchaseOrder: {
        ...(projectId ? { projectId } : {}),
        ...(excludePoId ? { id: { not: excludePoId } } : {}),
        status: { not: "REJECTED" },
      },
    },
    select: {
      id: true,
      rabItemId: true,
      purchaseOrder: {
        select: {
          id: true,
          poNumber: true,
          status: true,
          jasa: { select: { nama: true } },
        },
      },
    },
  });

  for (const row of rows) {
    if (!row.rabItemId || map.has(row.rabItemId)) continue;
    map.set(row.rabItemId, {
      poItemId: row.id,
      poId: row.purchaseOrder?.id || null,
      poNumber: row.purchaseOrder?.poNumber || "Draft PO",
      poStatus: row.purchaseOrder?.status || null,
      jasaName: row.purchaseOrder?.jasa?.nama || "-",
    });
  }
  return map;
}

/**
 * Cari kunci PO non-borongan (PO Material atau PO Upah biasa) yang aktif pada rabItemIds tertentu
 * untuk mencegah konflik pembelian ganda dengan PO Borongan.
 */
async function findActiveNonBoronganLocksByRabItem(db, projectId, rabItemIds = [], { excludePoId = null } = {}) {
  const locks = new Map();
  const uniqueIds = [...new Set((rabItemIds || []).filter(Boolean))];
  if (!projectId || uniqueIds.length === 0 || !db?.purchaseOrderItem?.findMany) return locks;

  const idSet = new Set(uniqueIds);
  const rows = await db.purchaseOrderItem.findMany({
    where: {
      isRejected: false,
      isBorongan: false,
      purchaseOrder: {
        projectId,
        isBorongan: false,
        ...(excludePoId ? { id: { not: excludePoId } } : {}),
        status: { not: "REJECTED" },
      },
      OR: [
        { rabItemId: { in: uniqueIds } },
        { materialRequest: { rabItemId: { in: uniqueIds } } },
      ],
    },
    select: {
      rabItemId: true,
      description: true,
      materialRequest: { select: { rabItemId: true } },
      purchaseOrder: { select: { id: true, poNumber: true, kategoriPO: true, status: true } },
    },
  });

  for (const row of rows) {
    const resolvedRabId =
      (row.rabItemId && idSet.has(row.rabItemId) ? row.rabItemId : null) ||
      (row.materialRequest?.rabItemId && idSet.has(row.materialRequest.rabItemId)
        ? row.materialRequest.rabItemId
        : null);
    if (!resolvedRabId) continue;
    if (!locks.has(resolvedRabId)) locks.set(resolvedRabId, []);
    locks.get(resolvedRabId).push({
      poId: row.purchaseOrder?.id || null,
      poNumber: row.purchaseOrder?.poNumber || "Draft PO",
      kategoriPO: row.purchaseOrder?.kategoriPO || "MATERIAL",
      status: row.purchaseOrder?.status || null,
      description: row.description,
    });
  }

  return locks;
}

module.exports = {
  MANUAL_PO_TARGETS,
  normalizeManualPoTarget,
  isJasaCategoryString,
  resolveItemManualPoTarget,
  assertProjectRabUnlockedForEdit,
  findActivePoLocksForRabItems,
  assertRabItemsNotLockedByActivePo,
  buildFinanceSyncItems,
  buildPoJasaRapPlanItems,
  buildPoBoronganRapPlanItems,
  findActiveBoronganRabItemMap,
  findActiveNonBoronganLocksByRabItem,
};
