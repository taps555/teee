"use strict";

const TECHNICAL_FIELDS = new Set(["createdAt", "updatedAt"]);
const SELLING_FIELDS = new Set(["rabUnitPrice", "rabTotalPrice"]);
const AUDIT_FIELDS = Object.freeze({
  BV_ITEM: [
    "id", "projectId", "name", "keterangan", "paymentUnit", "sourceJobTypeId",
    "isHeaderOnly", "groupId", "parentBvItemId", "workCategoryId", "workSubCategoryId",
    "totalVolume", "ecommerceLink", "disciplineLabel", "order", "linkedRabItemId",
    "linkedGroupId", "nameEcommerceLink", "breakdowns",
  ],
  RAB_ITEM: [
    "id", "projectId", "name", "paymentUnit", "groupId", "parentId", "volume", "category", "reference", "discipline", "grade",
    "workCategoryId", "workSubCategoryId", "sourceJobTypeId", "overheadPercent",
    "operationalPercent", "wastePercent", "profitPercent", "rapUnitPrice", "rapTotalPrice",
    "rabUnitPrice", "rabTotalPrice", "isByOwner", "isStip", "isHeaderOnly", "order", "components", "ohComponents", "linkedBvItemId",
  ],
  RAB_GROUP: [
    "id", "projectId", "name", "reference", "order", "parentId",
  ],
});

function actorFromRequest(req) {
  return {
    actorId: req?.user?.userId || req?.user?.id || null,
    actorName: req?.user?.name || req?.user?.username || null,
    actorRole: req?.user?.role || null,
  };
}

function snapshotInclude(entityType) {
  return entityType === "BV_ITEM" ? { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } } : { components: true };
}

function projectAuditSnapshot(value, entityType) {
  if (!value) return value;
  const fields = AUDIT_FIELDS[entityType];
  if (!fields) throw new Error("Jenis entitas riwayat tidak didukung.");
  const selected = Object.fromEntries(fields.map((field) => [field, value[field] ?? null]));
  return normalizeAuditSnapshot(selected);
}

function decimalLikeValue(value) {
  if (!value || typeof value !== "object") return null;
  const { s, e, d } = value;
  if (typeof s !== "number" || typeof e !== "number" || !Array.isArray(d)) return null;
  const digits = d.join("");
  const numeric = Number(`${s < 0 ? "-" : ""}${digits}e${e - (digits.length - 1)}`);
  return Number.isFinite(numeric) ? numeric : `${s < 0 ? "-" : ""}${digits}e${e - (digits.length - 1)}`;
}

function normalizeAuditSnapshot(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function") return null;
  if (Array.isArray(value)) return value.map(normalizeAuditSnapshot);
  if (typeof value !== "object") return value;

  // Nilai Decimal yang sudah kehilangan prototype (mis. hasil spread) tidak punya
  // toJSON, jadi diserialisasi manual agar Prisma tidak menolak objeknya.
  const decimalLike = decimalLikeValue(value);
  if (decimalLike !== null) return decimalLike;

  if (typeof value.toJSON === "function") {
    return normalizeAuditSnapshot(value.toJSON());
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, child]) => !TECHNICAL_FIELDS.has(key) && typeof child !== "function")
      .map(([key, child]) => [key, normalizeAuditSnapshot(child)]),
  );
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
}

function buildFieldChanges(beforeData = {}, afterData = {}) {
  const before = normalizeAuditSnapshot(beforeData) || {};
  const after = normalizeAuditSnapshot(afterData) || {};
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((field) => !TECHNICAL_FIELDS.has(field))
    .sort();

  return fields
    .filter((field) => stableSerialize(before[field]) !== stableSerialize(after[field]))
    .map((field) => ({ field, before: before[field] ?? null, after: after[field] ?? null }));
}

function assertUndoable(entry, { latestAppliedId } = {}) {
  if (!entry || !["UPDATE", "BULK_UPDATE", "SWITCH_JOB", "DELETE", "BULK_DELETE"].includes(entry.action)) {
    throw new Error("Jenis perubahan ini tidak dapat dibatalkan.");
  }
  if (entry.status !== "APPLIED") {
    throw new Error("Perubahan ini sudah dibatalkan atau tidak aktif.");
  }
  if (entry.action === "DELETE" || entry.action === "BULK_DELETE") {
    if (!entry.beforeData || typeof entry.beforeData !== "object" || Object.keys(entry.beforeData).length === 0) {
      throw new Error("Snapshot item yang dihapus tidak ditemukan atau tidak lengkap.");
    }
    return;
  }
  if (!entry.beforeData || !entry.afterData) {
    throw new Error("Snapshot perubahan tidak lengkap sehingga tidak dapat dibatalkan.");
  }
  if (latestAppliedId && latestAppliedId !== entry.id) {
    throw new Error("Hanya perubahan terbaru pada item ini yang dapat dibatalkan.");
  }
}

function assertUndoActor(entry, actorId, role) {
  if (role === "OWNER" || role === "ADMIN") return;
  if (!entry?.actorId) {
    const error = new Error("Riwayat tanpa identitas pembuat tidak dapat dibatalkan.");
    error.statusCode = 409;
    throw error;
  }
  if (entry.actorId !== actorId) {
    const error = new Error("Undo hanya dapat dilakukan oleh pembuat perubahan atau Admin.");
    error.statusCode = 403;
    throw error;
  }
}

function snapshotsEqual(left, right) {
  return stableSerialize(normalizeAuditSnapshot(left)) === stableSerialize(normalizeAuditSnapshot(right));
}

async function fetchEntitySnapshot(db, entityType, entityId) {
  if (entityType === "BV_ITEM") {
    return db.bvItem.findUnique({ where: { id: entityId }, include: snapshotInclude(entityType) });
  }
  if (entityType === "RAB_ITEM") {
    return db.rabItem.findUnique({ where: { id: entityId }, include: snapshotInclude(entityType) });
  }
  if (entityType === "RAB_GROUP") {
    return db.rabGroup.findUnique({ where: { id: entityId } });
  }
  throw new Error("Jenis entitas riwayat tidak didukung.");
}

async function appendUndoRecord(tx, historyRow, currentSnapshot, restoredSnapshot, req) {
  const actor = actorFromRequest(req);
  const beforeData = projectAuditSnapshot(currentSnapshot, historyRow.entityType);
  const afterData = projectAuditSnapshot(restoredSnapshot, historyRow.entityType);
  await tx.bvRabChangeHistory.create({
    data: {
      projectId: historyRow.projectId,
      entityType: historyRow.entityType,
      entityId: historyRow.entityId,
      itemName: historyRow.itemName,
      action: "UNDO",
      status: "APPLIED",
      beforeData,
      afterData,
      changes: buildFieldChanges(beforeData, afterData),
      ...actor,
    },
  });
}

async function recordChange(db, {
  entityType,
  entityId,
  projectId,
  itemName,
  action = "UPDATE",
  beforeData,
  afterData,
  req,
}) {
  const normalizedBefore = projectAuditSnapshot(beforeData, entityType);
  const normalizedAfter = projectAuditSnapshot(afterData, entityType);
  const changes = buildFieldChanges(normalizedBefore, normalizedAfter);
  if (changes.length === 0) return null;

  return db.bvRabChangeHistory.create({
    data: {
      projectId,
      entityType,
      entityId,
      itemName: itemName || normalizedAfter?.name || normalizedBefore?.name || null,
      action,
      beforeData: normalizedBefore,
      afterData: normalizedAfter,
      changes,
      ...actorFromRequest(req),
    },
  });
}

function sortTopologically(items, parentKey) {
  if (!Array.isArray(items) || items.length <= 1) return items || [];
  const map = new Map(items.map((it) => [it.id, it]));
  const result = [];
  const visited = new Set();

  function visit(item) {
    if (!item || visited.has(item.id)) return;
    const parentId = item[parentKey];
    if (parentId && map.has(parentId)) {
      visit(map.get(parentId));
    }
    visited.add(item.id);
    result.push(item);
  }

  for (const item of items) {
    visit(item);
  }
  return result;
}

async function collectBvSubtreeIds(db, seedIds) {
  const collected = new Set(seedIds || []);
  let frontier = [...collected];
  while (frontier.length > 0) {
    const children = await db.bvItem.findMany({
      where: { parentBvItemId: { in: frontier } },
      select: { id: true },
    });
    frontier = children.map((child) => child.id).filter((id) => !collected.has(id));
    frontier.forEach((id) => collected.add(id));
  }
  return [...collected];
}

async function collectRabSubtreeIds(db, seedIds) {
  const collected = new Set(seedIds || []);
  let frontier = [...collected];
  while (frontier.length > 0) {
    const children = await db.rabItem.findMany({
      where: { parentId: { in: frontier } },
      select: { id: true },
    });
    frontier = children.map((child) => child.id).filter((id) => !collected.has(id));
    frontier.forEach((id) => collected.add(id));
  }
  return [...collected];
}

async function recordDelete(db, {
  entityType,
  entityId,
  projectId,
  itemName,
  beforeData,
  req,
}) {
  if (entityType === "RAB_GROUP") {
    const rawGroups = beforeData?.groups || (beforeData?.id ? [beforeData] : []);
    const sortedGroups = sortTopologically(rawGroups, "parentId");
    const normalizedGroups = sortedGroups.map((g) => projectAuditSnapshot(g, "RAB_GROUP"));
    const normalizedBv = (beforeData?.bvItems || []).map((it) => projectAuditSnapshot(it, "BV_ITEM"));
    const normalizedRab = (beforeData?.rabItems || []).map((it) => projectAuditSnapshot(it, "RAB_ITEM"));
    const normalizedBefore = {
      groups: normalizedGroups,
      bvItems: normalizedBv,
      rabItems: normalizedRab,
      totalCount: normalizedGroups.length + normalizedBv.length + normalizedRab.length,
    };
    const summaryName = itemName || `Group "${normalizedGroups[0]?.name || "Pekerjaan"}"`;
    const changes = [{
      field: "status",
      before: `${normalizedGroups.length} group, ${normalizedBv.length} BV, ${normalizedRab.length} RAB`,
      after: "DELETED",
    }];

    return db.bvRabChangeHistory.create({
      data: {
        projectId,
        entityType,
        entityId: entityId || normalizedGroups[0]?.id || "group",
        itemName: summaryName,
        action: "DELETE",
        status: "APPLIED",
        beforeData: normalizedBefore,
        afterData: {},
        changes,
        ...actorFromRequest(req),
      },
    });
  }

  const parentKey = entityType === "BV_ITEM" ? "parentBvItemId" : "parentId";
  let normalizedBefore;
  let changes = [];
  let summaryName = itemName;

  if (beforeData && Array.isArray(beforeData.items)) {
    const sorted = sortTopologically(beforeData.items, parentKey);
    const normalizedItems = sorted.map((it) => projectAuditSnapshot(it, entityType));
    normalizedBefore = { items: normalizedItems, totalCount: normalizedItems.length };
    changes = [{ field: "status", before: `${normalizedItems.length} item aktif`, after: "DELETED" }];
    if (!summaryName) {
      summaryName = normalizedItems.length === 1
        ? normalizedItems[0]?.name
        : `${normalizedItems[0]?.name || "Item"} (dan ${normalizedItems.length - 1} sub-item)`;
    }
  } else {
    normalizedBefore = projectAuditSnapshot(beforeData, entityType);
    if (!normalizedBefore) return null;
    changes = Object.keys(normalizedBefore)
      .filter((field) => !TECHNICAL_FIELDS.has(field) && normalizedBefore[field] !== null && normalizedBefore[field] !== undefined)
      .map((field) => ({ field, before: normalizedBefore[field], after: null }));
    summaryName = summaryName || normalizedBefore?.name || null;
  }

  return db.bvRabChangeHistory.create({
    data: {
      projectId,
      entityType,
      entityId: entityId || (normalizedBefore.items ? normalizedBefore.items[0]?.id : "item"),
      itemName: summaryName,
      action: "DELETE",
      status: "APPLIED",
      beforeData: normalizedBefore,
      afterData: {},
      changes,
      ...actorFromRequest(req),
    },
  });
}

async function recordBulkDelete(db, {
  entityType,
  projectId,
  itemName,
  items,
  req,
}) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const parentKey = entityType === "BV_ITEM" ? "parentBvItemId" : "parentId";
  const sorted = sortTopologically(items, parentKey);
  const normalizedItems = sorted.map((it) => projectAuditSnapshot(it, entityType));
  const count = normalizedItems.length;
  const primaryName = normalizedItems[0]?.name || "Item";
  const summaryName = itemName || (count === 1 ? primaryName : `${primaryName} (dan ${count - 1} item lainnya)`);

  return db.bvRabChangeHistory.create({
    data: {
      projectId,
      entityType,
      entityId: sorted[0]?.id || "bulk",
      itemName: summaryName,
      action: "BULK_DELETE",
      status: "APPLIED",
      beforeData: { items: normalizedItems, totalCount: count },
      afterData: {},
      changes: [{ field: "status", before: `${count} item aktif`, after: "DELETED" }],
      ...actorFromRequest(req),
    },
  });
}

async function recordBulkChanges(db, changes) {
  const recorded = [];
  for (const change of changes || []) {
    const entry = await recordChange(db, { ...change, action: change.action || "BULK_UPDATE" });
    if (entry) recorded.push(entry);
  }
  return recorded;
}

function hasFullSellingRole(role) {
  return role === "OWNER" || role === "ADMIN";
}

function redactHistoryEntry(entry, role) {
  if (hasFullSellingRole(role) || entry?.entityType !== "RAB_ITEM") return entry;
  const redactSnapshot = (snapshot) => Object.fromEntries(
    Object.entries(snapshot || {}).filter(([field]) => !SELLING_FIELDS.has(field)),
  );
  return {
    ...entry,
    beforeData: redactSnapshot(entry.beforeData),
    afterData: redactSnapshot(entry.afterData),
    changes: (entry.changes || []).filter((change) => !SELLING_FIELDS.has(change.field)),
  };
}

async function restoreSnapshot(db, entityType, snapshot, changedFields, role) {
  const restrictedFields = hasFullSellingRole(role)
    ? new Set()
    : new Set(["rabUnitPrice", "rabTotalPrice"]);
  const fields = new Set((changedFields || []).filter((field) => !restrictedFields.has(field)));
  const scalarData = Object.fromEntries(
    [...fields]
      .filter((field) => field !== "breakdowns" && field !== "components")
      .map((field) => [field, snapshot[field]]),
  );

  if (entityType === "BV_ITEM") {
    const data = { ...scalarData };
    if (fields.has("breakdowns")) {
      data.breakdowns = {
        deleteMany: {},
        create: (snapshot.breakdowns || []).map(({ id, bvItemId, ...row }) => row),
      };
    }
    return db.bvItem.update({
      where: { id: snapshot.id },
      data,
      include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
    });
  }
  if (entityType === "RAB_ITEM") {
    const data = { ...scalarData };
    if (fields.has("components")) {
      data.components = {
        deleteMany: {},
        create: (snapshot.components || []).map(({ id, rabItemId, ...row }) => row),
      };
    }
    if (!hasFullSellingRole(role) && (fields.has("rapUnitPrice") || fields.has("overheadPercent"))) {
      const rapUnitPrice = fields.has("rapUnitPrice") ? Number(snapshot.rapUnitPrice) : Number(snapshot.rapUnitPrice);
      const overheadPercent = fields.has("overheadPercent") ? Number(snapshot.overheadPercent) : Number(snapshot.overheadPercent);
      data.rabUnitPrice = rapUnitPrice + rapUnitPrice * (overheadPercent / 100);
      data.rabTotalPrice = data.rabUnitPrice * Number(snapshot.volume || 0);
    }
    return db.rabItem.update({
      where: { id: snapshot.id },
      data,
      include: { components: true },
    });
  }
  throw new Error("Jenis entitas riwayat tidak didukung.");
}

async function safeForeignKey(model, id) {
  if (!id || !model || typeof model.findUnique !== "function") return null;
  try {
    const existing = await model.findUnique({ where: { id }, select: { id: true } });
    return existing ? id : null;
  } catch {
    return null;
  }
}

async function restoreSingleBvItem(db, snapshot, role) {
  const groupId = await safeForeignKey(db.rabGroup, snapshot.groupId);
  const linkedGroupId = await safeForeignKey(db.rabGroup, snapshot.linkedGroupId);
  const parentBvItemId = await safeForeignKey(db.bvItem, snapshot.parentBvItemId);
  const workCategoryId = await safeForeignKey(db.workCategory, snapshot.workCategoryId);
  const workSubCategoryId = await safeForeignKey(db.workSubCategory, snapshot.workSubCategoryId);
  const sourceJobTypeId = await safeForeignKey(db.jobType, snapshot.sourceJobTypeId);

  const breakdownsData = (snapshot.breakdowns || []).map(({ id, bvItemId, createdAt, updatedAt, ...row }) => ({
    keterangan: row.keterangan || null,
    panjang: row.panjang != null ? Number(row.panjang) : null,
    isPChecked: Boolean(row.isPChecked),
    lebar: row.lebar != null ? Number(row.lebar) : null,
    isLChecked: Boolean(row.isLChecked),
    tinggi: row.tinggi != null ? Number(row.tinggi) : null,
    isTChecked: Boolean(row.isTChecked),
    luas: row.luas != null ? Number(row.luas) : null,
    isLuasChecked: Boolean(row.isLuasChecked),
    keliling: row.keliling != null ? Number(row.keliling) : null,
    isKelChecked: Boolean(row.isKelChecked),
    diameter: row.diameter != null ? Number(row.diameter) : null,
    berat: row.berat != null ? Number(row.berat) : null,
    isBeratChecked: Boolean(row.isBeratChecked),
    jumlahSisi: row.jumlahSisi != null ? Number(row.jumlahSisi) : null,
    jumlahBh: row.jumlahBh != null ? Number(row.jumlahBh) : null,
    waste: row.waste != null ? Number(row.waste) : 0,
    subTotal: row.subTotal != null ? Number(row.subTotal) : 0,
  }));

  let linkedRabItemId = null;
  if (snapshot.linkedRabItemId) {
    const existingRab = await safeForeignKey(db.rabItem, snapshot.linkedRabItemId);
    if (existingRab) {
      try {
        const alreadyLinked = await db.bvItem.findFirst({ where: { linkedRabItemId: existingRab }, select: { id: true } });
        if (!alreadyLinked) {
          linkedRabItemId = existingRab;
        }
      } catch {
        // safe fallback
      }
    }
  }

  const existing = snapshot.id ? await db.bvItem.findUnique({ where: { id: snapshot.id }, select: { id: true } }) : null;

  return db.bvItem.create({
    data: {
      ...(existing ? {} : (snapshot.id ? { id: snapshot.id } : {})),
      projectId: snapshot.projectId,
      name: snapshot.name || "Item Pulih",
      keterangan: snapshot.keterangan || null,
      paymentUnit: snapshot.paymentUnit || null,
      sourceJobTypeId,
      isHeaderOnly: Boolean(snapshot.isHeaderOnly),
      groupId,
      parentBvItemId,
      workCategoryId,
      workSubCategoryId,
      totalVolume: snapshot.totalVolume != null ? Number(snapshot.totalVolume) : 0,
      ecommerceLink: snapshot.ecommerceLink || null,
      nameEcommerceLink: snapshot.nameEcommerceLink || null,
      disciplineLabel: snapshot.disciplineLabel || "GENERAL",
      order: snapshot.order != null ? Number(snapshot.order) : 0,
      linkedRabItemId,
      linkedGroupId: linkedGroupId || null,
      ...(breakdownsData.length > 0 ? { breakdowns: { create: breakdownsData } } : {}),
    },
    include: { breakdowns: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
  });
}

async function restoreSingleRabItem(db, snapshot, role) {
  const groupId = await safeForeignKey(db.rabGroup, snapshot.groupId);
  const parentId = await safeForeignKey(db.rabItem, snapshot.parentId);
  const workCategoryId = await safeForeignKey(db.workCategory, snapshot.workCategoryId);
  const workSubCategoryId = await safeForeignKey(db.workSubCategory, snapshot.workSubCategoryId);
  const sourceJobTypeId = await safeForeignKey(db.jobType, snapshot.sourceJobTypeId);

  const VALID_SECTIONS = new Set(["UPAH", "BAHAN", "ALAT"]);
  const componentsData = (snapshot.components || []).map(({ id, rabItemId, createdAt, updatedAt, ...row }, index) => ({
    name: row.name || "Komponen",
    unit: row.unit || "bh",
    section: VALID_SECTIONS.has(row.section) ? row.section : "BAHAN",
    coefficient: row.coefficient != null ? Number(row.coefficient) : 0,
    unitPrice: row.unitPrice != null ? Number(row.unitPrice) : 0,
    lineTotal: row.lineTotal != null ? Number(row.lineTotal) : 0,
    grade: row.grade || "A",
    order: row.order != null ? Number(row.order) : index,
  }));

  const existing = snapshot.id ? await db.rabItem.findUnique({ where: { id: snapshot.id }, select: { id: true } }) : null;

  const volume = snapshot.volume != null ? Number(snapshot.volume) : 0;
  const rapUnitPrice = snapshot.rapUnitPrice != null ? Number(snapshot.rapUnitPrice) : 0;
  const rapTotalPrice = snapshot.rapTotalPrice != null ? Number(snapshot.rapTotalPrice) : 0;
  const rabUnitPrice = snapshot.rabUnitPrice != null ? Number(snapshot.rabUnitPrice) : 0;
  const rabTotalPrice = snapshot.rabTotalPrice != null ? Number(snapshot.rabTotalPrice) : 0;

  const created = await db.rabItem.create({
    data: {
      ...(existing ? {} : (snapshot.id ? { id: snapshot.id } : {})),
      projectId: snapshot.projectId,
      name: snapshot.name || "Item Pulih",
      paymentUnit: snapshot.paymentUnit || "Ls",
      groupId,
      parentId,
      volume,
      category: snapshot.category || null,
      reference: snapshot.reference || null,
      discipline: snapshot.discipline || null,
      grade: snapshot.grade || null,
      workCategoryId,
      workSubCategoryId,
      sourceJobTypeId,
      overheadPercent: snapshot.overheadPercent != null ? Number(snapshot.overheadPercent) : 0,
      operationalPercent: snapshot.operationalPercent != null ? Number(snapshot.operationalPercent) : 0,
      wastePercent: snapshot.wastePercent != null ? Number(snapshot.wastePercent) : 0,
      profitPercent: snapshot.profitPercent != null ? Number(snapshot.profitPercent) : 0,
      rapUnitPrice,
      rapTotalPrice,
      rabUnitPrice,
      rabTotalPrice,
      isByOwner: Boolean(snapshot.isByOwner),
      isStip: Boolean(snapshot.isStip),
      manualPoTarget: snapshot.manualPoTarget || null,
      isHeaderOnly: Boolean(snapshot.isHeaderOnly),
      order: snapshot.order != null ? Number(snapshot.order) : 0,
      ...(snapshot.ohComponents ? { ohComponents: snapshot.ohComponents } : {}),
      ...(componentsData.length > 0 ? { components: { create: componentsData } } : {}),
    },
    include: { components: true },
  });

  // Re-link BV item if linkedBvItemId exists and that BV item exists without linkedRabItemId
  if (snapshot.linkedBvItemId) {
    try {
      const bvItem = await db.bvItem.findUnique({
        where: { id: snapshot.linkedBvItemId },
        select: { id: true, linkedRabItemId: true },
      });
      if (bvItem && !bvItem.linkedRabItemId) {
        await db.bvItem.update({
          where: { id: snapshot.linkedBvItemId },
          data: { linkedRabItemId: created.id },
        });
      }
    } catch {
      // safe fallback
    }
  }

  return created;
}

async function restoreDeletedEntity(db, entityType, snapshot, role) {
  if (!snapshot) throw new Error("Snapshot item tidak ditemukan.");

  if (entityType === "RAB_GROUP") {
    const rawGroups = snapshot.groups || (snapshot.id ? [snapshot] : []);
    const sortedGroups = sortTopologically(rawGroups, "parentId");
    const createdGroups = [];

    for (const g of sortedGroups) {
      const existing = await db.rabGroup.findUnique({ where: { id: g.id }, select: { id: true } });
      if (!existing) {
        const createdG = await db.rabGroup.create({
          data: {
            id: g.id,
            projectId: g.projectId,
            name: g.name,
            reference: g.reference || null,
            order: g.order != null ? Number(g.order) : 0,
            parentId: g.parentId || null,
          },
        });
        createdGroups.push(createdG);
      } else {
        createdGroups.push(existing);
      }
    }

    // Pulihkan BvItems kembali ke dalam grup
    const rawBvItems = snapshot.bvItems || [];
    const sortedBv = sortTopologically(rawBvItems, "parentBvItemId");
    const restoredBvItems = [];
    for (const bv of sortedBv) {
      const existingBv = await db.bvItem.findUnique({ where: { id: bv.id }, select: { id: true } });
      if (existingBv) {
        await db.bvItem.update({
          where: { id: bv.id },
          data: { groupId: bv.groupId },
        });
        restoredBvItems.push(existingBv);
      } else {
        const restored = await restoreSingleBvItem(db, bv, role);
        restoredBvItems.push(restored);
      }
    }

    // Pulihkan RabItems kembali ke dalam grup
    const rabItems = snapshot.rabItems || [];
    const sortedRab = sortTopologically(rabItems, "parentId");
    const restoredRabItems = [];
    for (const rab of sortedRab) {
      const restored = await restoreSingleRabItem(db, rab, role);
      restoredRabItems.push(restored);
    }

    return {
      id: rawGroups[0]?.id || "group-restored",
      name: rawGroups[0]?.name || "Group",
      groupsCount: createdGroups.length,
      bvCount: restoredBvItems.length,
      rabCount: restoredRabItems.length,
      isRestored: true,
    };
  }

  const items = Array.isArray(snapshot?.items)
    ? snapshot.items
    : Array.isArray(snapshot)
      ? snapshot
      : [snapshot];

  const parentKey = entityType === "BV_ITEM" ? "parentBvItemId" : "parentId";
  const sorted = sortTopologically(items, parentKey);
  const restoredItems = [];

  for (const itemSnapshot of sorted) {
    if (entityType === "BV_ITEM") {
      const restored = await restoreSingleBvItem(db, itemSnapshot, role);
      restoredItems.push(restored);
    } else if (entityType === "RAB_ITEM") {
      const restored = await restoreSingleRabItem(db, itemSnapshot, role);
      restoredItems.push(restored);
    } else {
      throw new Error("Jenis entitas riwayat tidak didukung.");
    }
  }

  return restoredItems.length === 1 ? restoredItems[0] : { count: restoredItems.length, items: restoredItems, id: restoredItems[0]?.id };
}

module.exports = {
  normalizeAuditSnapshot,
  projectAuditSnapshot,
  buildFieldChanges,
  assertUndoable,
  assertUndoActor,
  snapshotsEqual,
  actorFromRequest,
  fetchEntitySnapshot,
  appendUndoRecord,
  recordChange,
  recordBulkChanges,
  recordDelete,
  recordBulkDelete,
  collectBvSubtreeIds,
  collectRabSubtreeIds,
  sortTopologically,
  redactHistoryEntry,
  restoreSnapshot,
  restoreDeletedEntity,
};
