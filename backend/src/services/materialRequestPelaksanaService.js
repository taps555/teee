"use strict";

const prisma = require("../lib/prisma");
const { findActiveBoronganRabItemMap } = require("./rabManualPoService");

const REQUEST_STATUS = {
  MENUNGGU: "MENUNGGU",
  SEBAGIAN: "SEBAGIAN",
  SELESAI: "SELESAI",
  DIBATALKAN: "DIBATALKAN",
};

const ACTIVE_REQUEST_STATUSES = [REQUEST_STATUS.MENUNGGU, REQUEST_STATUS.SEBAGIAN];

function toNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function round4(value) {
  return Math.round((Number(value) || 0) * 10000) / 10000;
}

/**
 * Total qty PO yang masih aktif (bukan PO REJECTED dan bukan item yang di-reject).
 * `poItems` boleh berasal dari MaterialRequestItem maupun MaterialRequestPelaksanaItem.
 */
function sumActivePoQty(poItems = []) {
  return (poItems || []).reduce((sum, poItem) => {
    if (!poItem) return sum;
    if (poItem.isRejected) return sum;
    const poStatus = poItem.purchaseOrder?.status;
    if (poStatus === "REJECTED") return sum;
    return sum + toNumber(poItem.qty);
  }, 0);
}

function sumActiveReceived(poItems = []) {
  return (poItems || []).reduce((sum, poItem) => {
    if (!poItem) return sum;
    if (poItem.isRejected) return sum;
    const poStatus = poItem.purchaseOrder?.status;
    if (poStatus === "REJECTED") return sum;
    return sum + toNumber(poItem.receivedVolume);
  }, 0);
}

function computeOrderedQtyForRequestItem(item) {
  return round4(sumActivePoQty(item?.poItems || []));
}

/**
 * Status request item dihitung dari PO yang tertaut (requestItemId) + cancelledAt.
 */
function computeRequestItemStatus(item) {
  if (!item) return REQUEST_STATUS.MENUNGGU;
  if (item.cancelledAt) return REQUEST_STATUS.DIBATALKAN;
  const ordered = computeOrderedQtyForRequestItem(item);
  const qty = toNumber(item.qty);
  if (ordered <= 0) return REQUEST_STATUS.MENUNGGU;
  if (ordered + 1e-9 < qty) return REQUEST_STATUS.SEBAGIAN;
  return REQUEST_STATUS.SELESAI;
}

/**
 * Agregasi status satu baris RAB dari item-item material di bawahnya.
 */
function computeRabRowStatus(items = []) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return null;
  const active = list.filter((it) => !it.cancelledAt);
  if (active.length === 0) return REQUEST_STATUS.DIBATALKAN;
  const statuses = active.map((it) => computeRequestItemStatus(it));
  if (statuses.every((s) => s === REQUEST_STATUS.SELESAI)) return REQUEST_STATUS.SELESAI;
  if (statuses.some((s) => s === REQUEST_STATUS.SEBAGIAN || s === REQUEST_STATUS.SELESAI)) {
    return REQUEST_STATUS.SEBAGIAN;
  }
  return REQUEST_STATUS.MENUNGGU;
}

function serializeRequestItem(item) {
  const orderedQty = computeOrderedQtyForRequestItem(item);
  const qty = toNumber(item.qty);
  const remainingQty = Math.max(0, round4(qty - orderedQty));
  return {
    id: item.id,
    headerId: item.headerId,
    projectId: item.projectId,
    type: item.type,
    rabItemId: item.rabItemId || null,
    materialRequestItemId: item.materialRequestItemId || null,
    rabItemName: item.rabItemName || null,
    groupName: item.groupName || null,
    jobName: item.jobName || null,
    itemName: item.itemName,
    unit: item.unit,
    qty,
    orderedQty,
    remainingQty,
    status: computeRequestItemStatus(item),
    tanggalDibutuhkan: item.tanggalDibutuhkan || null,
    keterangan: item.keterangan || null,
    cancelledAt: item.cancelledAt || null,
    createdAt: item.createdAt,
    poItems: (item.poItems || []).map((poItem) => ({
      id: poItem.id,
      poId: poItem.purchaseOrder?.id || poItem.poId || null,
      poNumber: poItem.purchaseOrder?.poNumber || null,
      poStatus: poItem.purchaseOrder?.status || null,
      poTanggal: poItem.purchaseOrder?.tanggal || null,
      supplierName: poItem.purchaseOrder?.supplier?.name || null,
      qty: toNumber(poItem.qty),
      unit: poItem.unit || item.unit,
      description: poItem.description || item.itemName,
      isRejected: Boolean(poItem.isRejected),
      rejectReason: poItem.purchaseOrder?.rejectReason || null,
    })),
  };
}

function computeHeaderStatus(items = []) {
  const active = (items || []).filter((it) => it.status !== REQUEST_STATUS.DIBATALKAN);
  if (active.length === 0) return REQUEST_STATUS.DIBATALKAN;
  if (active.every((it) => it.status === REQUEST_STATUS.SELESAI)) return REQUEST_STATUS.SELESAI;
  if (active.some((it) => it.status === REQUEST_STATUS.SEBAGIAN || it.status === REQUEST_STATUS.SELESAI)) {
    return REQUEST_STATUS.SEBAGIAN;
  }
  return REQUEST_STATUS.MENUNGGU;
}

function serializeRequestHeader(header) {
  const items = (header.items || []).map(serializeRequestItem);
  const hasAnyPo = items.some((it) => it.orderedQty > 0);
  const hasRabItems = items.some((it) => it.type === "RAB");
  return {
    id: header.id,
    projectId: header.projectId,
    requestedById: header.requestedById || null,
    requestedByName:
      header.requestedByName ||
      header.requestedBy?.name ||
      (header.isMigration ? "Sistem / Migrasi" : "-"),
    isMigration: Boolean(header.isMigration),
    tanggalDibutuhkan: header.tanggalDibutuhkan || null,
    catatan: header.catatan || null,
    createdAt: header.createdAt,
    updatedAt: header.updatedAt,
    status: computeHeaderStatus(items),
    hasAnyPo,
    canEditDate: !hasAnyPo && hasRabItems,
    canCancel: !hasAnyPo,
    items,
  };
}

/**
 * Pilih metadata request yang relevan untuk satu MaterialRequestItem.
 * Prioritas: request aktif (MENUNGGU/SEBAGIAN) terbaru, lalu request terbaru.
 */
function pickRequestMetaForMrItem(mrItem) {
  const list = (mrItem?.pelaksanaRequestItems || []).filter((it) => !it.cancelledAt);
  if (list.length === 0) return null;
  const serialized = list.map((it) => {
    const orderedQty = computeOrderedQtyForRequestItem(it);
    const qty = toNumber(it.qty);
    return {
      id: it.id,
      headerId: it.headerId,
      type: it.type,
      status: computeRequestItemStatus(it),
      qty,
      orderedQty,
      remainingQty: Math.max(0, round4(qty - orderedQty)),
      tanggalDibutuhkan: it.tanggalDibutuhkan || it.header?.tanggalDibutuhkan || null,
      requestedByName: it.header?.requestedByName || null,
      requestedById: it.header?.requestedById || null,
      requestedAt: it.header?.createdAt || it.createdAt || null,
      rabItemId: it.rabItemId || null,
      rabItemName: it.rabItemName || null,
      keterangan: it.keterangan || null,
    };
  });
  const active = serialized
    .filter((it) => ACTIVE_REQUEST_STATUSES.includes(it.status))
    .sort((a, b) => new Date(b.requestedAt || 0) - new Date(a.requestedAt || 0));
  if (active.length > 0) return active[0];
  return serialized.sort((a, b) => new Date(b.requestedAt || 0) - new Date(a.requestedAt || 0))[0];
}

function hasCancelledOrActiveRequest(mrItem) {
  return (mrItem?.pelaksanaRequestItems || []).some((it) => !it.cancelledAt);
}

function isMrItemRequested(mrItem) {
  return hasCancelledOrActiveRequest(mrItem);
}

const MR_ITEM_INCLUDE = {
  rabItem: { select: { id: true, name: true } },
  poItems: {
    select: {
      qty: true,
      receivedVolume: true,
      isRejected: true,
      purchaseOrder: { select: { status: true } },
    },
  },
  pelaksanaRequestItems: {
    include: {
      header: {
        select: { id: true, requestedByName: true, requestedById: true, createdAt: true, tanggalDibutuhkan: true },
      },
      poItems: {
        select: {
          qty: true,
          isRejected: true,
          purchaseOrder: { select: { status: true } },
        },
      },
    },
  },
};

async function loadProjectMrItems(db, projectId) {
  return db.materialRequestItem.findMany({
    where: { header: { projectId } },
    include: MR_ITEM_INCLUDE,
    orderBy: { id: "asc" },
  });
}

/**
 * Board Kelola Material: baris RAB (RabItem leaf) + material + progress + request aktif.
 */
async function buildBoard(projectId, { db = prisma } = {}) {
  const [mrItems, boronganMap] = await Promise.all([
    loadProjectMrItems(db, projectId),
    findActiveBoronganRabItemMap(db, projectId),
  ]);

  const rows = new Map();

  for (const item of mrItems) {
    if (item.category === "UPAH") continue;
    if (item.rabItemId && boronganMap.has(item.rabItemId)) continue;

    const estimated = toNumber(item.estimatedVolume);
    const ordered = round4(sumActivePoQty(item.poItems || []));
    const received = round4(sumActiveReceived(item.poItems || []));
    const remaining = Math.max(0, round4(estimated - ordered));
    const isCompleted = Boolean(item.isCompleted);
    const isFulfilled = isCompleted || remaining <= 0;
    const reqMeta = pickRequestMetaForMrItem(item);

    const rowKey = item.rabItemId ? `rab:${item.rabItemId}` : `mr:${item.id}`;
    if (!rows.has(rowKey)) {
      rows.set(rowKey, {
        key: rowKey,
        rabItemId: item.rabItemId || null,
        materialRequestItemId: item.rabItemId ? null : item.id,
        rabItemName: item.rabItem?.name || item.jobName || item.itemName,
        groupName: item.groupName || "Tanpa Group",
        jobName: item.jobName || null,
        materials: [],
      });
    }

    rows.get(rowKey).materials.push({
      mrItemId: item.id,
      itemName: item.itemName,
      unit: item.unit,
      category: item.category || null,
      estimatedVolume: estimated,
      orderedVolume: ordered,
      receivedVolume: received,
      remainingVolume: remaining,
      pricePerUnit: toNumber(item.pricePerUnit),
      isCompleted,
      isFulfilled,
      requestItemId: reqMeta?.id || null,
      requestHeaderId: reqMeta?.headerId || null,
      requestStatus: reqMeta?.status || null,
      requestQty: reqMeta?.qty ?? null,
      requestOrderedQty: reqMeta?.orderedQty ?? null,
      requestRemainingQty: reqMeta?.remainingQty ?? null,
      tanggalDibutuhkan: reqMeta?.tanggalDibutuhkan || null,
      requestedByName: reqMeta?.requestedByName || null,
    });
  }

  const result = [...rows.values()].map((row) => {
    const materials = row.materials;
    const totalItems = materials.length;
    const fulfilledItems = materials.filter((m) => m.isFulfilled).length;
    const progressPct = totalItems > 0 ? Math.round((fulfilledItems / totalItems) * 100) : 0;

    const activeMeta = materials
      .map((m) => ({
        requestItemId: m.requestItemId,
        requestHeaderId: m.requestHeaderId,
        requestStatus: m.requestStatus,
        requestQty: m.requestQty,
        requestOrderedQty: m.requestOrderedQty,
        requestRemainingQty: m.requestRemainingQty,
        tanggalDibutuhkan: m.tanggalDibutuhkan,
        requestedByName: m.requestedByName,
      }))
      .filter((m) => m.requestHeaderId);

    const activeRequestMeta =
      activeMeta.find((m) => ACTIVE_REQUEST_STATUSES.includes(m.requestStatus)) ||
      activeMeta[0] ||
      null;

    const hasActiveRequest = activeMeta.some((m) => ACTIVE_REQUEST_STATUSES.includes(m.requestStatus));
    const hasRemaining = materials.some((m) => !m.isCompleted && m.remainingVolume > 0);

    return {
      ...row,
      totalItems,
      fulfilledItems,
      progressPct,
      activeRequest: activeRequestMeta,
      hasActiveRequest,
      canRequest: hasRemaining && !hasActiveRequest,
    };
  });

  return {
    rows: result.sort((a, b) => String(a.groupName).localeCompare(String(b.groupName)) || String(a.rabItemName).localeCompare(String(b.rabItemName))),
  };
}

async function listRequests(projectId, { db = prisma } = {}) {
  const headers = await db.materialRequestPelaksana.findMany({
    where: { projectId },
    include: {
      requestedBy: { select: { id: true, name: true, role: true } },
      items: {
        orderBy: { createdAt: "asc" },
        include: {
          poItems: {
            include: {
              purchaseOrder: {
                select: {
                  id: true,
                  poNumber: true,
                  status: true,
                  tanggal: true,
                  supplier: { select: { name: true } },
                  rejectReason: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  return headers.map(serializeRequestHeader);
}

async function getRequestHeader(headerId, { db = prisma } = {}) {
  const header = await db.materialRequestPelaksana.findUnique({
    where: { id: headerId },
    include: {
      requestedBy: { select: { id: true, name: true, role: true } },
      items: {
        orderBy: { createdAt: "asc" },
        include: {
          poItems: {
            include: {
              purchaseOrder: {
                select: {
                  id: true,
                  poNumber: true,
                  status: true,
                  tanggal: true,
                  supplier: { select: { name: true } },
                  rejectReason: true,
                },
              },
            },
          },
        },
      },
    },
  });
  if (!header) {
    const error = new Error("Permintaan material tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }
  return header;
}

function normalizeTargets(targets = []) {
  const list = Array.isArray(targets) ? targets : [];
  const seen = new Set();
  const out = [];
  for (const t of list) {
    if (!t) continue;
    const rabItemId = t.rabItemId ? String(t.rabItemId) : null;
    const materialRequestItemId = t.materialRequestItemId ? String(t.materialRequestItemId) : null;
    if (!rabItemId && !materialRequestItemId) continue;
    const key = rabItemId ? `rab:${rabItemId}` : `mr:${materialRequestItemId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ rabItemId, materialRequestItemId });
  }
  return out;
}

function parseDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toDateKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isBeforeToday(value) {
  const key = toDateKey(value);
  if (!key) return false;
  return key < toDateKey(new Date());
}

function assertNotBeforeToday(value, label) {
  if (isBeforeToday(value)) {
    const error = new Error(`${label} tidak boleh sebelum tanggal hari ini.`);
    error.statusCode = 400;
    throw error;
  }
}

function normalizeManualItems(manualItems = []) {
  const list = Array.isArray(manualItems) ? manualItems : [];
  return list.map((raw, index) => {
    const itemName = String(raw?.itemName || "").trim();
    const unit = String(raw?.unit || "").trim();
    const qty = toNumber(raw?.qty);
    if (!itemName) {
      const error = new Error(`Item manual #${index + 1}: nama barang wajib diisi.`);
      error.statusCode = 400;
      throw error;
    }
    if (!(qty > 0)) {
      const error = new Error(`Item manual "${itemName}": qty harus lebih dari 0.`);
      error.statusCode = 400;
      throw error;
    }
    if (!unit) {
      const error = new Error(`Item manual "${itemName}": satuan wajib diisi.`);
      error.statusCode = 400;
      throw error;
    }
    return {
      itemName,
      unit,
      qty,
      tanggalDibutuhkan: parseDate(raw?.tanggalDibutuhkan),
      keterangan: raw?.keterangan ? String(raw.keterangan).trim() : null,
      groupName: raw?.groupName ? String(raw.groupName).trim() : null,
    };
  });
}

/**
 * Buat pengiriman baru (header + item RAB + item manual).
 */
async function createRequest({ projectId, tanggalDibutuhkan, targets, manualItems, user }, { db = prisma } = {}) {
  if (!projectId) {
    const error = new Error("Project wajib dipilih.");
    error.statusCode = 400;
    throw error;
  }

  const normalizedTargets = normalizeTargets(targets);
  const normalizedManual = normalizeManualItems(manualItems);
  if (normalizedTargets.length === 0 && normalizedManual.length === 0) {
    const error = new Error("Pilih minimal 1 baris pekerjaan atau tambahkan item manual.");
    error.statusCode = 400;
    throw error;
  }

  const headerDate = parseDate(tanggalDibutuhkan);
  if (normalizedTargets.length > 0 && !headerDate) {
    const error = new Error("Tanggal barang harus datang wajib diisi untuk baris pekerjaan RAB.");
    error.statusCode = 400;
    throw error;
  }
  if (headerDate) {
    assertNotBeforeToday(headerDate, "Tanggal barang harus datang");
  }

  const project = await db.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) {
    const error = new Error("Project tidak ditemukan.");
    error.statusCode = 404;
    throw error;
  }

  const [mrItems, boronganMap] = await Promise.all([
    loadProjectMrItems(db, projectId),
    findActiveBoronganRabItemMap(db, projectId),
  ]);

  const mrById = new Map(mrItems.map((it) => [it.id, it]));
  const mrByRabItemId = new Map();
  for (const it of mrItems) {
    if (!it.rabItemId) continue;
    if (!mrByRabItemId.has(it.rabItemId)) mrByRabItemId.set(it.rabItemId, []);
    mrByRabItemId.get(it.rabItemId).push(it);
  }

  // Kumpulkan baris RAB yang sudah punya request aktif (MENUNGGU/SEBAGIAN).
  const activeRabItemIds = new Set();
  const activeMrItemIds = new Set();
  for (const it of mrItems) {
    for (const reqItem of it.pelaksanaRequestItems || []) {
      if (reqItem.cancelledAt) continue;
      const status = computeRequestItemStatus(reqItem);
      if (!ACTIVE_REQUEST_STATUSES.includes(status)) continue;
      if (reqItem.rabItemId) activeRabItemIds.add(reqItem.rabItemId);
      if (reqItem.materialRequestItemId) activeMrItemIds.add(reqItem.materialRequestItemId);
    }
  }

  const itemsToCreate = [];
  const usedMrIds = new Set();

  const pushMrItem = (mrItem) => {
    if (!mrItem || usedMrIds.has(mrItem.id)) return;
    if (mrItem.category === "UPAH") return;
    if (mrItem.isCompleted) return;
    if (mrItem.rabItemId && boronganMap.has(mrItem.rabItemId)) return;

    const ordered = sumActivePoQty(mrItem.poItems || []);
    const remaining = round4(toNumber(mrItem.estimatedVolume) - ordered);
    if (remaining <= 0) return;

    if (activeMrItemIds.has(mrItem.id)) {
      const error = new Error(`Material "${mrItem.itemName}" sudah memiliki permintaan aktif.`);
      error.statusCode = 409;
      throw error;
    }

    usedMrIds.add(mrItem.id);
    itemsToCreate.push({
      projectId,
      type: "RAB",
      rabItemId: mrItem.rabItemId || null,
      materialRequestItemId: mrItem.id,
      rabItemName: mrItem.rabItem?.name || mrItem.jobName || mrItem.itemName,
      groupName: mrItem.groupName || null,
      jobName: mrItem.jobName || null,
      itemName: mrItem.itemName,
      unit: mrItem.unit || "-",
      qty: remaining,
      tanggalDibutuhkan: headerDate,
    });
  };

  for (const target of normalizedTargets) {
    if (target.rabItemId) {
      if (activeRabItemIds.has(target.rabItemId)) {
        const error = new Error("Baris pekerjaan ini sudah memiliki permintaan aktif.");
        error.statusCode = 409;
        throw error;
      }
      const list = mrByRabItemId.get(target.rabItemId) || [];
      if (list.length === 0) {
        const error = new Error("Baris pekerjaan RAB tidak ditemukan pada kebutuhan material project ini.");
        error.statusCode = 400;
        throw error;
      }
      for (const mrItem of list) pushMrItem(mrItem);
    } else if (target.materialRequestItemId) {
      const mrItem = mrById.get(target.materialRequestItemId);
      if (!mrItem) {
        const error = new Error("Item kebutuhan material tidak ditemukan.");
        error.statusCode = 400;
        throw error;
      }
      pushMrItem(mrItem);
    }
  }

  if (normalizedTargets.length > 0 && itemsToCreate.length === 0) {
    const error = new Error("Baris pekerjaan yang dipilih sudah terpenuhi / tidak punya sisa kebutuhan.");
    error.statusCode = 400;
    throw error;
  }

  for (const manual of normalizedManual) {
    const itemDate = manual.tanggalDibutuhkan || headerDate;
    if (!itemDate) {
      const error = new Error(`Item manual "${manual.itemName}": tanggal dibutuhkan wajib diisi.`);
      error.statusCode = 400;
      throw error;
    }
    assertNotBeforeToday(itemDate, `Tanggal item manual "${manual.itemName}"`);
    itemsToCreate.push({
      projectId,
      type: "MANUAL",
      rabItemId: null,
      materialRequestItemId: null,
      rabItemName: null,
      groupName: manual.groupName,
      jobName: null,
      itemName: manual.itemName,
      unit: manual.unit,
      qty: manual.qty,
      tanggalDibutuhkan: itemDate,
      keterangan: manual.keterangan,
    });
  }

  const created = await db.materialRequestPelaksana.create({
    data: {
      projectId,
      requestedById: user?.id || user?.userId || null,
      requestedByName: user?.name || user?.username || null,
      isMigration: false,
      tanggalDibutuhkan: headerDate,
      catatan: null,
      items: { create: itemsToCreate },
    },
    include: {
      requestedBy: { select: { id: true, name: true, role: true } },
      items: {
        include: {
          poItems: {
            include: {
              purchaseOrder: {
                select: {
                  id: true,
                  poNumber: true,
                  status: true,
                  tanggal: true,
                  supplier: { select: { name: true } },
                  rejectReason: true,
                },
              },
            },
          },
        },
      },
    },
  });

  return serializeRequestHeader(created);
}

async function updateRequestDate(headerId, tanggalDibutuhkan, { db = prisma } = {}) {
  const header = await getRequestHeader(headerId, { db });
  const items = header.items || [];
  const hasAnyPo = items.some((it) => computeOrderedQtyForRequestItem(it) > 0);
  if (hasAnyPo) {
    const error = new Error("Tanggal tidak dapat diubah karena sudah ada PO pada pengiriman ini.");
    error.statusCode = 409;
    throw error;
  }
  const newDate = parseDate(tanggalDibutuhkan);
  if (!newDate) {
    const error = new Error("Tanggal barang harus datang wajib diisi.");
    error.statusCode = 400;
    throw error;
  }
  assertNotBeforeToday(newDate, "Tanggal barang harus datang");

  await db.$transaction(async (tx) => {
    await tx.materialRequestPelaksana.update({
      where: { id: headerId },
      data: { tanggalDibutuhkan: newDate },
    });
    await tx.materialRequestPelaksanaItem.updateMany({
      where: { headerId, type: "RAB", cancelledAt: null },
      data: { tanggalDibutuhkan: newDate },
    });
  });

  const updated = await getRequestHeader(headerId, { db });
  return serializeRequestHeader(updated);
}

async function cancelRequestItems(headerId, itemIds = [], { db = prisma } = {}) {
  const header = await getRequestHeader(headerId, { db });
  const idSet = new Set((Array.isArray(itemIds) ? itemIds : []).map(String));
  if (idSet.size === 0) {
    const error = new Error("Pilih minimal 1 baris yang akan dibatalkan.");
    error.statusCode = 400;
    throw error;
  }

  const targets = (header.items || []).filter((it) => idSet.has(it.id));
  if (targets.length === 0) {
    const error = new Error("Baris permintaan tidak ditemukan pada pengiriman ini.");
    error.statusCode = 400;
    throw error;
  }

  const blocked = targets.find((it) => computeOrderedQtyForRequestItem(it) > 0);
  if (blocked) {
    const error = new Error(`Baris "${blocked.itemName}" sudah memiliki PO sehingga tidak bisa dibatalkan.`);
    error.statusCode = 409;
    throw error;
  }

  const idsToCancel = targets.filter((it) => !it.cancelledAt).map((it) => it.id);
  if (idsToCancel.length > 0) {
    await db.materialRequestPelaksanaItem.updateMany({
      where: { id: { in: idsToCancel }, headerId },
      data: { cancelledAt: new Date() },
    });
  }

  const updated = await getRequestHeader(headerId, { db });
  return serializeRequestHeader(updated);
}

async function cancelRequestHeader(headerId, { db = prisma } = {}) {
  const header = await getRequestHeader(headerId, { db });
  const blocked = (header.items || []).find((it) => computeOrderedQtyForRequestItem(it) > 0);
  if (blocked) {
    const error = new Error(`Pengiriman tidak bisa dibatalkan karena "${blocked.itemName}" sudah memiliki PO.`);
    error.statusCode = 409;
    throw error;
  }
  await db.materialRequestPelaksanaItem.updateMany({
    where: { headerId, cancelledAt: null },
    data: { cancelledAt: new Date() },
  });
  const updated = await getRequestHeader(headerId, { db });
  return serializeRequestHeader(updated);
}

module.exports = {
  REQUEST_STATUS,
  ACTIVE_REQUEST_STATUSES,
  MR_ITEM_INCLUDE,
  toNumber,
  round4,
  sumActivePoQty,
  sumActiveReceived,
  computeOrderedQtyForRequestItem,
  computeRequestItemStatus,
  computeRabRowStatus,
  serializeRequestItem,
  serializeRequestHeader,
  computeHeaderStatus,
  pickRequestMetaForMrItem,
  isMrItemRequested,
  buildBoard,
  listRequests,
  getRequestHeader,
  createRequest,
  updateRequestDate,
  cancelRequestItems,
  cancelRequestHeader,
};
