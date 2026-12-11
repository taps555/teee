"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  toUtcDateKey,
  getJakartaTodayKey,
  utcDateFromKey,
  computeItemScheduleTiming,
  statusForProgress,
} = require("./scheduleStatusHelper");
const { buildDailySummary } = require("./effectiveProgressService");

const UNLOCKED_SPK_STATUSES = ["DITANDATANGANI", "SELESAI"];
const LOCKED_CATEGORY_MESSAGE = "SPK Subcon kategori ini belum di tandatangani";
const UNCATEGORIZED_ID = "__UNCATEGORIZED__";
const NON_SUBCON_CATEGORY_ID = "__NON_SUBCON__";

const SUBCON_UPLOAD_PREFIX = "/uploads/progress-subcon/";
const SUBCON_UPLOAD_DIR = path.resolve(
  process.cwd(),
  "public/uploads/progress-subcon",
);

const PROGRESS_UPLOAD_PREFIX = "/uploads/progress/";
const PROGRESS_UPLOAD_DIR = path.resolve(
  process.cwd(),
  "public/uploads/progress",
);

function resolveSafeUploadPath(photoUrl, prefix, baseDir) {
  if (typeof photoUrl !== "string") return null;
  const trimmed = photoUrl.trim();
  if (!trimmed.startsWith(prefix)) return null;
  const relativeName = trimmed.slice(prefix.length);
  if (
    !relativeName ||
    relativeName.includes("/") ||
    relativeName.includes("\\") ||
    relativeName.includes("..")
  ) {
    return null;
  }
  const resolved = path.resolve(baseDir, relativeName);
  const dirWithSep = baseDir.endsWith(path.sep)
    ? baseDir
    : baseDir + path.sep;
  if (!resolved.startsWith(dirWithSep)) return null;
  return resolved;
}

function resolveSafeSubconPhotoPath(photoUrl) {
  return resolveSafeUploadPath(photoUrl, SUBCON_UPLOAD_PREFIX, SUBCON_UPLOAD_DIR);
}

function resolveSafeProgressPhotoPath(photoUrl) {
  return resolveSafeUploadPath(photoUrl, PROGRESS_UPLOAD_PREFIX, PROGRESS_UPLOAD_DIR);
}

function unlinkUploadFiles(photoUrls = [], resolver, logLabel) {
  for (const url of photoUrls || []) {
    const safeFilePath = resolver(url);
    if (!safeFilePath) continue;
    fs.unlink(safeFilePath, (err) => {
      if (err && err.code !== "ENOENT") {
        console.error(logLabel, safeFilePath, err.message);
      }
    });
  }
}

function unlinkSubconPhotoFiles(photoUrls = []) {
  unlinkUploadFiles(
    photoUrls,
    resolveSafeSubconPhotoPath,
    "Gagal menghapus file foto progress subcon:",
  );
}

function unlinkProgressPhotoFiles(photoUrls = []) {
  unlinkUploadFiles(
    photoUrls,
    resolveSafeProgressPhotoPath,
    "Gagal menghapus file foto progress non-subcon:",
  );
}

function extractSubconPartyName(contract = {}, poItem = null, scope = {}) {
  return (
    scope?.contractorName ||
    poItem?.purchaseOrder?.jasa?.nama ||
    poItem?.purchaseOrder?.attn ||
    contract?.partyData?.secondParty?.name ||
    contract?.snapshot?.partyData?.secondParty?.name ||
    contract?.partyData?.contractorName ||
    contract?.partyData?.name ||
    contract?.snapshot?.party?.name ||
    "-"
  );
}

function resolveGroupMeta(rabItem) {
  const group = rabItem?.group || null;
  if (!group) {
    return {
      groupId: null,
      groupName: "Tanpa Group",
      topOrder: Number.MAX_SAFE_INTEGER,
      subOrder: Number.MAX_SAFE_INTEGER,
    };
  }
  if (group.parent) {
    return {
      groupId: group.id,
      groupName: group.name,
      topOrder: Number(group.parent.order ?? 0),
      subOrder: Number(group.order ?? 0),
    };
  }
  return {
    groupId: group.id,
    groupName: String(group.name || "").toUpperCase(),
    topOrder: Number(group.order ?? 0),
    subOrder: -1,
  };
}

function statusForSubcon(rekapPercent, timing) {
  const base = statusForProgress(rekapPercent);
  if (base === "SELESAI" && timing?.isCompletedLate) {
    return "SELESAI (TELAT)";
  }
  return base;
}

/**
 * Muat seluruh item SPK Subcon (status DITANDATANGANI / SELESAI) untuk suatu proyek,
 * lengkapi fallback dari PurchaseOrderItem & RabItem (group, TimeSchedule, kategori),
 * lalu susun status lock/unlock per kategori.
 */
async function loadSubconProjectContext(prisma, projectId) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      client: true,
      workCategories: {
        include: {
          workCategory: {
            include: {
              subCategories: {
                where: { isActive: true },
                orderBy: { sortOrder: "asc" },
              },
            },
          },
        },
      },
    },
  });
  if (!project) return null;

  const contracts = await prisma.spkContract.findMany({
    where: {
      projectId,
      type: "SUBCON",
      status: { in: UNLOCKED_SPK_STATUSES },
    },
    orderBy: [{ issuedAt: "asc" }, { createdAt: "asc" }],
  });

  const poJasaItemIds = new Set();
  const candidateRabItemIds = new Set();
  for (const contract of contracts) {
    for (const scope of contract.snapshot?.workScope || []) {
      const poItemId = scope?.poJasaItemId || scope?.rabItemId;
      if (poItemId) poJasaItemIds.add(poItemId);
      if (scope?.rabItemId) candidateRabItemIds.add(scope.rabItemId);
    }
  }

  // Fallback untuk SPK Subcon lama: ambil PurchaseOrderItem untuk tahu rabItemId & nama Subcon asli.
  const poItemMap = new Map();
  if (poJasaItemIds.size > 0 && prisma.purchaseOrderItem?.findMany) {
    const poItems = await prisma.purchaseOrderItem.findMany({
      where: { id: { in: Array.from(poJasaItemIds) } },
      select: {
        id: true,
        rabItemId: true,
        description: true,
        unit: true,
        qty: true,
        unitPrice: true,
        total: true,
        purchaseOrder: {
          select: {
            id: true,
            poNumber: true,
            jasaId: true,
            attn: true,
            jasa: { select: { id: true, nama: true, code: true } },
          },
        },
      },
    });
    for (const poItem of poItems) {
      poItemMap.set(poItem.id, poItem);
      if (poItem.rabItemId) candidateRabItemIds.add(poItem.rabItemId);
    }
  }

  const rabItemMap = new Map();
  let allProjectRabItems = [];
  if (prisma.rabItem?.findMany) {
    const rabItems = await prisma.rabItem.findMany({
      where: { projectId },
      include: {
        group: { include: { parent: true } },
        parent: {
          include: {
            workCategory: true,
            bvItem: { include: { workCategory: true } },
          },
        },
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
        timeSchedule: true,
        dailyProgress: {
          orderBy: { date: "asc" },
        },
      },
      orderBy: { order: "asc" },
    });
    allProjectRabItems = rabItems || [];
    for (const rab of allProjectRabItems) {
      rabItemMap.set(rab.id, rab);
    }
  }

  const progressRows =
    contracts.length > 0 && prisma.dailyProgressSubcon?.findMany
      ? await prisma.dailyProgressSubcon.findMany({
          where: {
            spkContractId: { in: contracts.map((c) => c.id) },
          },
          orderBy: { date: "asc" },
        })
      : [];

  const progressByItemKey = new Map();
  for (const row of progressRows) {
    const key = `${row.spkContractId}::${row.poJasaItemId}`;
    if (!progressByItemKey.has(key)) progressByItemKey.set(key, []);
    progressByItemKey.get(key).push(row);
  }

  const activeProjectCategories = (project.workCategories || [])
    .filter(
      (c) =>
        c.isActive !== false &&
        c.workCategory?.isActive !== false &&
        String(c.workCategory?.code || "").toUpperCase() !== "GENERAL",
    )
    .map((c) => c.workCategory)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  const categoryById = new Map(activeProjectCategories.map((c) => [c.id, c]));
  const categoryByCode = new Map(
    activeProjectCategories.map((c) => [String(c.code || "").toUpperCase(), c]),
  );

  const rawItems = [];
  contracts.forEach((contract, contractIndex) => {
    const scopes = Array.isArray(contract.snapshot?.workScope)
      ? contract.snapshot.workScope
      : [];
    scopes.forEach((scope, scopeIndex) => {
      const poJasaItemId =
        scope?.poJasaItemId || scope?.rabItemId || `scope-${scopeIndex}`;
      const poItem = poItemMap.get(poJasaItemId) || null;

      let rabItemId = poItem?.rabItemId || null;
      if (!rabItemId && scope?.rabItemId && rabItemMap.has(scope.rabItemId)) {
        rabItemId = scope.rabItemId;
      } else if (
        !rabItemId &&
        scope?.rabItemId &&
        scope.rabItemId !== scope?.poJasaItemId
      ) {
        rabItemId = scope.rabItemId;
      }

      const rabItem = rabItemId ? rabItemMap.get(rabItemId) || null : null;

      // Resolve WorkCategory
      let resolvedCategory =
        (scope?.workCategoryId && categoryById.get(scope.workCategoryId)) ||
        rabItem?.workCategory ||
        rabItem?.bvItem?.workCategory ||
        rabItem?.parent?.workCategory ||
        rabItem?.parent?.bvItem?.workCategory ||
        (scope?.workCategoryCode &&
          categoryByCode.get(String(scope.workCategoryCode).toUpperCase())) ||
        null;

      if (
        !resolvedCategory &&
        scope?.workCategoryId &&
        (scope?.workCategoryCode || scope?.workCategoryName)
      ) {
        resolvedCategory = {
          id: scope.workCategoryId,
          code: scope.workCategoryCode || scope.workCategoryName,
          name: scope.workCategoryName || scope.workCategoryCode,
          subCategories: [],
        };
      }

      if (
        resolvedCategory &&
        String(resolvedCategory.code || "").toUpperCase() === "GENERAL"
      ) {
        resolvedCategory = null;
      }

      const workCategoryId = resolvedCategory?.id || UNCATEGORIZED_ID;
      const workCategoryCode = resolvedCategory?.code || "LAINNYA";
      const workCategoryName = resolvedCategory?.name || "Tanpa Kategori";

      // Resolve WorkSubCategory
      const resolvedSubCategory =
        rabItem?.workSubCategory ||
        rabItem?.bvItem?.workSubCategory ||
        (scope?.workSubCategoryId
          ? {
              id: scope.workSubCategoryId,
              code: scope.workSubCategoryCode || null,
              name: scope.workSubCategoryName || null,
            }
          : null);

      const workSubCategoryId =
        resolvedSubCategory?.id || scope?.workSubCategoryId || null;
      const workSubCategoryCode =
        resolvedSubCategory?.code || scope?.workSubCategoryCode || null;
      const workSubCategoryName =
        resolvedSubCategory?.name || scope?.workSubCategoryName || null;

      const volume = Number(scope?.volume ?? poItem?.qty ?? 0);
      const satuanHarga = Number(scope?.unitPrice ?? poItem?.unitPrice ?? 0);
      const dealTotalPrice = Number(
        scope?.totalPrice ?? poItem?.total ?? volume * satuanHarga,
      );

      const itemKey = `${contract.id}::${poJasaItemId}`;
      const groupMeta = resolveGroupMeta(rabItem);

      rawItems.push({
        itemKey,
        isNonSubcon: false,
        spkContractId: contract.id,
        spkNumber: contract.spkNumber || "-",
        spkStatus: contract.status,
        spkSignedAt: contract.signedAt || null,
        spkContractValue: Number(contract.contractValue || 0),
        poId: scope?.poId || poItem?.purchaseOrder?.id || null,
        poNumber: scope?.poNumber || poItem?.purchaseOrder?.poNumber || null,
        poJasaItemId,
        rabItemId,
        contractorName: extractSubconPartyName(contract, poItem, scope),
        name: scope?.name || poItem?.description || rabItem?.name || "-",
        paymentUnit: scope?.unit || poItem?.unit || rabItem?.paymentUnit || "-",
        volume,
        satuanHarga,
        dealTotalPrice,
        workCategoryId,
        workCategoryCode,
        workCategoryName,
        originalWorkCategoryCode: resolvedCategory?.code || null,
        workSubCategoryId,
        workSubCategoryCode,
        workSubCategoryName,
        workSubCategory: workSubCategoryId
          ? {
              id: workSubCategoryId,
              code: workSubCategoryCode,
              name: workSubCategoryName,
            }
          : null,
        groupId: groupMeta.groupId,
        groupName: groupMeta.groupName,
        groupTopOrder: groupMeta.topOrder,
        groupSubOrder: groupMeta.subOrder,
        rabOrder: Number(rabItem?.order ?? Number.MAX_SAFE_INTEGER),
        contractIndex,
        scopeIndex,
        isChild: Boolean(rabItem?.parentId || rabItem?.bvItem?.parentBvItemId),
        hasChildren: false,
        isByOwner: Boolean(rabItem?.isByOwner),
        isStip: Boolean(rabItem?.isStip),
        timeSchedule: rabItem?.timeSchedule || null,
        dailyProgress: progressByItemKey.get(itemKey) || [],
      });
    });
  });

  // Urutkan item sesuai urutan Group RAB -> Order RAB -> urutan SPK -> urutan scope.
  rawItems.sort(
    (a, b) =>
      a.groupTopOrder - b.groupTopOrder ||
      a.groupSubOrder - b.groupSubOrder ||
      a.rabOrder - b.rabOrder ||
      a.contractIndex - b.contractIndex ||
      a.scopeIndex - b.scopeIndex,
  );

  // Bangun daftar item Non-Subcon (leaf RabItem yang belum terikat di SPK Subcon aktif).
  const subconRabItemIds = new Set(
    rawItems.map((it) => it.rabItemId).filter(Boolean),
  );
  const parentBvItemIds = new Set(
    allProjectRabItems.map((it) => it.bvItem?.parentBvItemId).filter(Boolean),
  );
  const parentRabItemIds = new Set(
    allProjectRabItems.map((it) => it.parentId).filter(Boolean),
  );

  const nonSubconItems = [];
  allProjectRabItems.forEach((rab, idx) => {
    const isParentWithChildren =
      parentBvItemIds.has(rab.bvItem?.id) || parentRabItemIds.has(rab.id);
    if (rab.isHeaderOnly || isParentWithChildren || subconRabItemIds.has(rab.id)) {
      return;
    }

    const groupMeta = resolveGroupMeta(rab);
    const origCategory =
      rab.workCategory ||
      rab.bvItem?.workCategory ||
      rab.parent?.workCategory ||
      rab.parent?.bvItem?.workCategory ||
      null;
    const origSubCategory = rab.workSubCategory || rab.bvItem?.workSubCategory || null;
    const volume = Number(rab.volume || 0);
    const satuanHarga = Number(rab.rapUnitPrice ?? rab.rabUnitPrice ?? 0);
    const dealTotalPrice = Number(rab.rapTotalPrice ?? rab.rabTotalPrice ?? 0);

    nonSubconItems.push({
      itemKey: `non-subcon::${rab.id}`,
      isNonSubcon: true,
      spkContractId: null,
      spkNumber: null,
      spkStatus: null,
      spkSignedAt: null,
      spkContractValue: 0,
      poId: null,
      poNumber: null,
      poJasaItemId: null,
      rabItemId: rab.id,
      contractorName: "Non-Subcon / Internal",
      name: rab.name || "-",
      paymentUnit: rab.paymentUnit || "-",
      volume,
      satuanHarga,
      dealTotalPrice,
      workCategoryId: NON_SUBCON_CATEGORY_ID,
      workCategoryCode: "NON-SUBCON",
      workCategoryName: "Non-Subcon / Internal",
      originalWorkCategoryCode: origCategory?.code || rab.discipline || null,
      workSubCategoryId: origSubCategory?.id || rab.workSubCategoryId || null,
      workSubCategoryCode: origSubCategory?.code || null,
      workSubCategoryName: origSubCategory?.name || null,
      workSubCategory: origSubCategory
        ? {
            id: origSubCategory.id,
            code: origSubCategory.code,
            name: origSubCategory.name,
          }
        : null,
      groupId: groupMeta.groupId,
      groupName: groupMeta.groupName,
      groupTopOrder: groupMeta.topOrder,
      groupSubOrder: groupMeta.subOrder,
      rabOrder: Number(rab.order ?? idx),
      contractIndex: Number.MAX_SAFE_INTEGER,
      scopeIndex: idx,
      isChild: Boolean(rab.parentId || rab.bvItem?.parentBvItemId),
      hasChildren: false,
      isByOwner: Boolean(rab.isByOwner),
      isStip: Boolean(rab.isStip),
      timeSchedule: rab.timeSchedule || null,
      dailyProgress: Array.isArray(rab.dailyProgress) ? rab.dailyProgress : [],
    });
  });

  nonSubconItems.sort(
    (a, b) =>
      a.groupTopOrder - b.groupTopOrder ||
      a.groupSubOrder - b.groupSubOrder ||
      a.rabOrder - b.rabOrder ||
      a.scopeIndex - b.scopeIndex,
  );

  // Susun daftar kategori (aktif di project + kategori ekstra dari SPK yang ada jika belum terdaftar).
  const categoriesMap = new Map();
  for (const cat of activeProjectCategories) {
    categoriesMap.set(cat.id, {
      workCategoryId: cat.id,
      code: cat.code,
      name: cat.name,
      subCategories: cat.subCategories || [],
      isNonSubcon: false,
      unlocked: false,
      spkCount: 0,
      itemCount: 0,
      spksMap: new Map(),
    });
  }

  for (const item of rawItems) {
    if (!categoriesMap.has(item.workCategoryId)) {
      categoriesMap.set(item.workCategoryId, {
        workCategoryId: item.workCategoryId,
        code: item.workCategoryCode,
        name: item.workCategoryName,
        subCategories: [],
        isNonSubcon: false,
        unlocked: false,
        spkCount: 0,
        itemCount: 0,
        spksMap: new Map(),
      });
    }
    const bucket = categoriesMap.get(item.workCategoryId);
    bucket.unlocked = true;
    bucket.itemCount += 1;
    if (!bucket.spksMap.has(item.spkContractId)) {
      bucket.spksMap.set(item.spkContractId, {
        id: item.spkContractId,
        spkNumber: item.spkNumber,
        contractorName: item.contractorName,
        contractValue: item.spkContractValue,
        signedAt: item.spkSignedAt,
      });
    }
    bucket.spkCount = bucket.spksMap.size;
  }

  if (nonSubconItems.length > 0) {
    categoriesMap.set(NON_SUBCON_CATEGORY_ID, {
      workCategoryId: NON_SUBCON_CATEGORY_ID,
      code: "NON-SUBCON",
      name: "Non-Subcon / Internal",
      subCategories: [],
      isNonSubcon: true,
      unlocked: true,
      spkCount: 0,
      itemCount: nonSubconItems.length,
      spksMap: new Map(),
    });
    rawItems.push(...nonSubconItems);
  }

  const categories = Array.from(categoriesMap.values()).map((bucket) => ({
    workCategoryId: bucket.workCategoryId,
    code: bucket.code,
    name: bucket.name,
    subCategories: bucket.subCategories,
    isNonSubcon: Boolean(bucket.isNonSubcon),
    unlocked: bucket.unlocked,
    spkCount: bucket.spkCount,
    itemCount: bucket.itemCount,
    spks: Array.from(bucket.spksMap.values()),
  }));

  return {
    project,
    contracts,
    categories,
    rawItems,
  };
}

/**
 * Bangun payload lengkap Join Opname Subcon untuk kategori (dan subkategori) tertentu.
 */
function buildJoinOpnameSubconPayload(
  context,
  { workCategoryId = null, discipline = null, workSubCategoryId = null } = {},
) {
  const { project, categories, rawItems } = context;

  let selectedCategory = null;
  if (workCategoryId) {
    selectedCategory =
      categories.find((c) => c.workCategoryId === workCategoryId) || null;
  } else if (discipline) {
    const codeUpper = String(discipline).trim().toUpperCase();
    selectedCategory =
      categories.find(
        (c) =>
          String(c.code || "").toUpperCase() === codeUpper ||
          c.workCategoryId === discipline,
      ) || null;
  } else {
    selectedCategory =
      categories.find((c) => !c.isNonSubcon && c.unlocked) ||
      categories.find((c) => c.unlocked) ||
      null;
  }

  const isNonSubconView = Boolean(selectedCategory?.isNonSubcon);
  const sanitizedCategories = categories.map(
    ({ subCategories: _subs, ...rest }) => rest,
  );

  if (!selectedCategory || !selectedCategory.unlocked) {
    return {
      projectId: project.id,
      projectName: project.name,
      startDate: project.startDate,
      locked: true,
      lockMessage: LOCKED_CATEGORY_MESSAGE,
      isNonSubconView,
      activeWorkCategoryId: selectedCategory?.workCategoryId || null,
      activeWorkCategoryCode: selectedCategory?.code || null,
      activeWorkCategoryName: selectedCategory?.name || null,
      categories: sanitizedCategories,
      subcategories: [],
      subCategoryCounts: {},
      unlockedSpks: [],
      totalContract: 0,
      totalDays: 0,
      days: [],
      dailySummary: [],
      items: [],
    };
  }

  const categoryItems = rawItems.filter(
    (it) => it.workCategoryId === selectedCategory.workCategoryId,
  );

  // Hitung daftar & jumlah subkategori dari seluruh item pada kategori terpilih
  const subCategoryCounts = {};
  const subCategoryMap = new Map();
  for (const sub of selectedCategory.subCategories || []) {
    if (sub.isActive !== false) {
      subCategoryMap.set(sub.id, {
        id: sub.id,
        code: sub.code,
        name: sub.name,
        sortOrder: sub.sortOrder ?? 0,
      });
    }
  }
  for (const it of categoryItems) {
    if (!it.workSubCategoryId) continue;
    subCategoryCounts[it.workSubCategoryId] =
      (subCategoryCounts[it.workSubCategoryId] || 0) + 1;
    if (!subCategoryMap.has(it.workSubCategoryId)) {
      subCategoryMap.set(it.workSubCategoryId, {
        id: it.workSubCategoryId,
        code: it.workSubCategoryCode || it.workSubCategoryName || "-",
        name: it.workSubCategoryName || it.workSubCategoryCode || "-",
        sortOrder: 9999,
      });
    }
  }
  const subcategories = Array.from(subCategoryMap.values())
    .filter((sub) => (subCategoryCounts[sub.id] || 0) > 0)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  const visibleItems = workSubCategoryId
    ? categoryItems.filter((it) => it.workSubCategoryId === workSubCategoryId)
    : categoryItems;

  const totalContract = visibleItems.reduce(
    (sum, it) => sum + Number(it.dealTotalPrice || 0),
    0,
  );

  const todayKey = getJakartaTodayKey();
  const projectStartKey = toUtcDateKey(project.startDate);
  let rangeStartKey = projectStartKey;
  let rangeEndKey = projectStartKey;
  let hasActiveLateItem = false;

  for (const it of visibleItems) {
    const tsStart = toUtcDateKey(it.timeSchedule?.startDate);
    const tsEnd = toUtcDateKey(it.timeSchedule?.endDate);
    if (tsStart && (!rangeStartKey || tsStart < rangeStartKey)) {
      rangeStartKey = tsStart;
    }
    if (tsEnd && (!rangeEndKey || tsEnd > rangeEndKey)) {
      rangeEndKey = tsEnd;
    }

    const timing = computeItemScheduleTiming({
      timeSchedule: it.timeSchedule,
      dailyProgress: it.dailyProgress,
      hasChildren: false,
      referenceDateKey: todayKey,
    });
    if (timing.isActiveLate) hasActiveLateItem = true;

    for (const p of it.dailyProgress || []) {
      const pKey = toUtcDateKey(p.date);
      if (!pKey) continue;
      if (!rangeStartKey || pKey < rangeStartKey) rangeStartKey = pKey;
      if (!rangeEndKey || pKey > rangeEndKey) rangeEndKey = pKey;
    }
  }

  if (hasActiveLateItem && (!rangeEndKey || todayKey > rangeEndKey)) {
    rangeEndKey = todayKey;
  }

  let totalDays = 0;
  const days = [];
  if (rangeStartKey && rangeEndKey && rangeEndKey >= rangeStartKey) {
    const startUtc = utcDateFromKey(rangeStartKey);
    const endUtc = utcDateFromKey(rangeEndKey);
    const baseUtc = projectStartKey ? utcDateFromKey(projectStartKey) : startUtc;
    const spanDays =
      Math.round((endUtc.getTime() - startUtc.getTime()) / 86400000) + 1;
    totalDays = Math.max(0, spanDays);

    for (let d = 0; d < totalDays; d++) {
      const date = new Date(startUtc.getTime() + d * 86400000);
      const diffFromBase = Math.round(
        (date.getTime() - baseUtc.getTime()) / 86400000,
      );
      const dayNumber = diffFromBase >= 0 ? diffFromBase + 1 : diffFromBase;
      days.push({ dayNumber, date });
    }
  }

  const unlockedSpkMap = new Map();
  const items = visibleItems.map((it) => {
    if (!it.isNonSubcon && it.spkContractId && !unlockedSpkMap.has(it.spkContractId)) {
      unlockedSpkMap.set(it.spkContractId, {
        id: it.spkContractId,
        spkNumber: it.spkNumber,
        contractorName: it.contractorName,
        contractValue: it.spkContractValue,
        signedAt: it.spkSignedAt,
      });
    }

    const progressEntries = {};
    const progressByDate = new Map(
      (it.dailyProgress || []).map((p) => {
        const pVal = Number(p.progressPercent);
        const dateKey = toUtcDateKey(p.date);
        const entry = { percent: pVal, photoUrls: p.photoUrls || [] };
        if (dateKey) progressEntries[dateKey] = entry;
        return [dateKey, entry];
      }),
    );

    const timing = computeItemScheduleTiming({
      timeSchedule: it.timeSchedule,
      dailyProgress: it.dailyProgress,
      hasChildren: false,
      referenceDateKey: todayKey,
    });

    const weight =
      totalContract > 0 ? (Number(it.dealTotalPrice || 0) / totalContract) * 100 : 0;
    const rekapProgress = timing.rekapProgress;
    const tsStartKey = timing.tsStartKey;
    const tsEndKey = timing.tsEndKey;
    const hasSchedule = timing.hasSchedule;

    const dailyBreakdown = [];
    let runningItemProgress = 0;
    for (const day of days) {
      const key = toUtcDateKey(day.date);
      const pData = progressByDate.get(key);
      const progress = pData ? pData.percent : 0;
      const photoUrls = pData ? pData.photoUrls : [];
      const hasActualWork = Boolean(
        pData && (pData.percent > 0 || (pData.photoUrls || []).length > 0),
      );
      runningItemProgress += progress;
      const clampedCum = Math.min(100, Math.max(0, runningItemProgress));

      const inSchedule = hasSchedule
        ? key >= tsStartKey && key <= tsEndKey
        : true;

      let timingTag = null;
      if (hasSchedule) {
        if (key < tsStartKey && hasActualWork) {
          timingTag = "EARLY";
        } else if (
          key > tsEndKey &&
          (hasActualWork || (rekapProgress < 100 && key <= todayKey))
        ) {
          timingTag = "LATE";
        }
      }

      dailyBreakdown.push({
        dayNumber: day.dayNumber,
        date: day.date,
        progress,
        photoUrls,
        bobot: weight * (progress / 100),
        volume: (progress / 100) * Number(it.volume || 0),
        cumulativeProgress: Math.round(clampedCum * 100) / 100,
        cumulativeBobot: weight * (clampedCum / 100),
        inSchedule,
        hasProgress: Boolean(pData),
        timingTag,
      });
    }

    return {
      itemKey: it.itemKey,
      isNonSubcon: Boolean(it.isNonSubcon),
      spkContractId: it.spkContractId,
      spkNumber: it.spkNumber,
      contractorName: it.contractorName,
      poId: it.poId,
      poNumber: it.poNumber,
      poJasaItemId: it.poJasaItemId,
      rabItemId: it.rabItemId,
      name: it.name,
      paymentUnit: it.paymentUnit,
      volume: it.volume,
      dealTotalPrice: it.dealTotalPrice,
      satuanHarga: it.satuanHarga,
      weight,
      groupId: it.groupId,
      groupName: it.groupName,
      isChild: it.isChild,
      hasChildren: false,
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
      progressEntries,
      workCategoryId: it.workCategoryId,
      workCategoryCode: it.workCategoryCode,
      workCategoryName: it.workCategoryName,
      originalWorkCategoryCode: it.originalWorkCategoryCode || null,
      workSubCategoryId: it.workSubCategoryId,
      workSubCategoryCode: it.workSubCategoryCode,
      workSubCategoryName: it.workSubCategoryName,
      workSubCategory: it.workSubCategory,
      dailyBreakdown,
      rekapProgress,
      status: statusForSubcon(rekapProgress, timing),
      isByOwner: it.isByOwner,
      isStip: it.isStip,
    };
  });

  const dailySummary = buildDailySummary(days, items);

  return {
    projectId: project.id,
    projectName: project.name,
    startDate: project.startDate,
    locked: false,
    lockMessage: null,
    isNonSubconView,
    activeWorkCategoryId: selectedCategory.workCategoryId,
    activeWorkCategoryCode: selectedCategory.code,
    activeWorkCategoryName: selectedCategory.name,
    categories: sanitizedCategories,
    subcategories,
    subCategoryCounts,
    unlockedSpks: Array.from(unlockedSpkMap.values()),
    totalContract,
    totalDays,
    days,
    dailySummary,
    items,
  };
}

module.exports = {
  UNLOCKED_SPK_STATUSES,
  LOCKED_CATEGORY_MESSAGE,
  NON_SUBCON_CATEGORY_ID,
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
};
