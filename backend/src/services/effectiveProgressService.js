"use strict";

const { toUtcDateKey, utcDateFromKey } = require("./scheduleStatusHelper");

const UNLOCKED_SPK_STATUSES = ["DITANDATANGANI", "SELESAI"];

function appendUniquePhotos(target, seen, urls) {
  if (!Array.isArray(urls)) return;
  for (const url of urls) {
    if (!url || seen.has(url)) continue;
    seen.add(url);
    target.push(url);
  }
}

function normalizeLegacyEntries(legacyDailyProgress = []) {
  const sorted = [...(legacyDailyProgress || [])]
    .filter(Boolean)
    .map((p) => {
      const dateKey = toUtcDateKey(p?.date);
      return {
        date: dateKey
          ? p.date instanceof Date
            ? p.date
            : utcDateFromKey(dateKey)
          : null,
        progressPercent: Number(p.progressPercent || 0),
        photoUrls: Array.isArray(p.photoUrls) ? [...p.photoUrls] : [],
        _dateKey: dateKey || "",
      };
    })
    .sort((a, b) => a._dateKey.localeCompare(b._dateKey));

  // Capping kumulatif maks 100% per item secara kronologis (samakan dengan jalur subcon)
  let runningTotal = 0;
  return sorted.map(({ _dateKey, ...entry }) => {
    let pct = Math.max(0, entry.progressPercent);
    if (runningTotal + pct > 100) {
      pct = Math.max(0, 100 - runningTotal);
    }
    runningTotal += pct;
    return {
      ...entry,
      progressPercent: Math.round(pct * 10000) / 10000,
    };
  });
}

/**
 * Muat konteks progress efektif (SPK Subcon DITANDATANGANI/SELESAI + DailyProgressSubcon)
 * untuk satu atau banyak project sekaligus secara efisien dan aman terhadap mock minimal.
 */
async function loadEffectiveProgressContext(prisma, projectIds = []) {
  const uniqueProjectIds = Array.from(
    new Set((projectIds || []).filter(Boolean)),
  );
  const byProject = new Map();

  for (const pid of uniqueProjectIds) {
    byProject.set(pid, {
      scopesByRabId: new Map(),
      subconMappedRabIds: new Set(),
      rowsByScopeKey: new Map(),
      rowsByRabId: new Map(),
    });
  }

  if (
    uniqueProjectIds.length === 0 ||
    !prisma?.spkContract?.findMany ||
    !prisma?.dailyProgressSubcon?.findMany
  ) {
    return { byProject };
  }

  const contracts = await prisma.spkContract.findMany({
    where: {
      projectId: { in: uniqueProjectIds },
      type: "SUBCON",
      status: { in: UNLOCKED_SPK_STATUSES },
    },
    select: {
      id: true,
      projectId: true,
      spkNumber: true,
      status: true,
      snapshot: true,
    },
  });

  if (!Array.isArray(contracts) || contracts.length === 0) {
    return { byProject };
  }

  const poJasaItemIds = new Set();
  const contractProjectMap = new Map();
  for (const contract of contracts) {
    contractProjectMap.set(contract.id, contract.projectId);
    const scopes = Array.isArray(contract.snapshot?.workScope)
      ? contract.snapshot.workScope
      : [];
    for (const scope of scopes) {
      const poItemId = scope?.poJasaItemId || scope?.rabItemId;
      if (poItemId) poJasaItemIds.add(poItemId);
    }
  }

  const poItemMap = new Map();
  if (poJasaItemIds.size > 0 && prisma.purchaseOrderItem?.findMany) {
    const poItems = await prisma.purchaseOrderItem.findMany({
      where: { id: { in: Array.from(poJasaItemIds) } },
      select: {
        id: true,
        rabItemId: true,
        qty: true,
        total: true,
      },
    });
    for (const poItem of poItems || []) {
      poItemMap.set(poItem.id, poItem);
    }
  }

  for (const contract of contracts) {
    const bucket = byProject.get(contract.projectId);
    if (!bucket) continue;

    const scopes = Array.isArray(contract.snapshot?.workScope)
      ? contract.snapshot.workScope
      : [];
    scopes.forEach((scope, idx) => {
      const poJasaItemId =
        scope?.poJasaItemId || scope?.rabItemId || `scope-${idx}`;
      const poItem = poItemMap.get(poJasaItemId) || null;

      let rabItemId = poItem?.rabItemId || null;
      if (
        !rabItemId &&
        scope?.rabItemId &&
        scope.rabItemId !== scope?.poJasaItemId
      ) {
        rabItemId = scope.rabItemId;
      }

      if (!rabItemId) return;

      const volume = Number(scope?.volume ?? poItem?.qty ?? 0);
      const unitPrice = Number(scope?.unitPrice ?? 0);
      const totalPrice = Number(
        scope?.totalPrice ?? poItem?.total ?? volume * unitPrice,
      );
      const scopeWeight =
        totalPrice > 0 ? totalPrice : volume > 0 ? volume : 1;

      bucket.subconMappedRabIds.add(rabItemId);
      if (!bucket.scopesByRabId.has(rabItemId)) {
        bucket.scopesByRabId.set(rabItemId, []);
      }
      bucket.scopesByRabId.get(rabItemId).push({
        spkContractId: contract.id,
        spkNumber: contract.spkNumber || "-",
        poJasaItemId,
        volume,
        totalPrice,
        scopeWeight,
      });
    });
  }

  const contractIds = contracts.map((c) => c.id);
  const progressRows = await prisma.dailyProgressSubcon.findMany({
    where: { spkContractId: { in: contractIds } },
    orderBy: { date: "asc" },
  });

  for (const row of progressRows || []) {
    const pid = contractProjectMap.get(row.spkContractId);
    const bucket = pid ? byProject.get(pid) : null;
    if (!bucket) continue;

    const scopeKey = `${row.spkContractId}::${row.poJasaItemId}`;
    if (!bucket.rowsByScopeKey.has(scopeKey)) {
      bucket.rowsByScopeKey.set(scopeKey, []);
    }
    bucket.rowsByScopeKey.get(scopeKey).push(row);

    if (row.rabItemId) {
      bucket.subconMappedRabIds.add(row.rabItemId);
      if (!bucket.rowsByRabId.has(row.rabItemId)) {
        bucket.rowsByRabId.set(row.rabItemId, []);
      }
      bucket.rowsByRabId.get(row.rabItemId).push(row);
    }
  }

  return { byProject };
}

/**
 * Menentukan progress harian efektif untuk satu RabItem sesuai aturan Opsi A:
 * - Prioritas DailyProgressSubcon (tertimbang bila >1 scope memetakan ke item yg sama)
 * - Fallback ke DailyProgress historis/non-subcon bila belum ada entry subcon.
 */
function resolveEffectiveDailyProgress(
  context,
  projectId,
  rabItemId,
  legacyDailyProgress = [],
) {
  const bucket = context?.byProject?.get(projectId);
  if (!bucket || !rabItemId) {
    return {
      entries: normalizeLegacyEntries(legacyDailyProgress),
      source: "NON_SUBCON",
      isSubconMapped: false,
    };
  }

  const scopes = bucket.scopesByRabId.get(rabItemId) || [];
  const isSubconMapped = bucket.subconMappedRabIds.has(rabItemId);

  const seenRowIds = new Set();
  const scopeEntries = scopes.map((scope) => {
    const scopeKey = `${scope.spkContractId}::${scope.poJasaItemId}`;
    const rawRows = bucket.rowsByScopeKey.get(scopeKey) || [];
    const uniqueRows = [];
    for (const r of rawRows) {
      const uid =
        r.id ||
        `${r.spkContractId}::${r.poJasaItemId}::${toUtcDateKey(r.date)}`;
      if (seenRowIds.has(uid)) continue;
      seenRowIds.add(uid);
      uniqueRows.push(r);
    }
    return { scope, rows: uniqueRows };
  });

  // Cadangan apabila ada row dengan rabItemId cocok tapi poJasaItemId di scope lama berbeda
  const fallbackRabRows = [];
  for (const r of bucket.rowsByRabId.get(rabItemId) || []) {
    const uid =
      r.id ||
      `${r.spkContractId}::${r.poJasaItemId}::${toUtcDateKey(r.date)}`;
    if (seenRowIds.has(uid)) continue;
    seenRowIds.add(uid);
    fallbackRabRows.push(r);
  }
  if (fallbackRabRows.length > 0) {
    scopeEntries.push({
      scope: { scopeWeight: 1 },
      rows: fallbackRabRows,
    });
  }

  const activeScopeEntries = scopeEntries.filter((se) => se.rows.length > 0);
  const totalSubconRows = activeScopeEntries.reduce(
    (sum, se) => sum + se.rows.length,
    0,
  );

  if (totalSubconRows === 0) {
    return {
      entries: normalizeLegacyEntries(legacyDailyProgress),
      source: isSubconMapped ? "LEGACY_CLIENT" : "NON_SUBCON",
      isSubconMapped,
    };
  }

  const dateAgg = new Map();

  if (scopes.length <= 1 && activeScopeEntries.length <= 1) {
    for (const row of activeScopeEntries[0].rows) {
      const dateKey = toUtcDateKey(row.date);
      if (!dateKey) continue;
      if (!dateAgg.has(dateKey)) {
        dateAgg.set(dateKey, {
          percent: 0,
          photoUrls: [],
          seenPhotos: new Set(),
        });
      }
      const bucketDate = dateAgg.get(dateKey);
      bucketDate.percent += Number(row.progressPercent || 0);
      appendUniquePhotos(
        bucketDate.photoUrls,
        bucketDate.seenPhotos,
        row.photoUrls,
      );
    }
  } else {
    const weightBaseEntries =
      scopes.length > 1
        ? scopeEntries
        : activeScopeEntries;
    const totalScopeWeight = weightBaseEntries.reduce(
      (sum, se) => sum + Math.max(0, Number(se.scope.scopeWeight || 1)),
      0,
    );
    const denom = totalScopeWeight > 0 ? totalScopeWeight : weightBaseEntries.length || 1;

    for (const se of weightBaseEntries) {
      const wRatio =
        Math.max(0, Number(se.scope.scopeWeight || 1)) / denom;
      for (const row of se.rows) {
        const dateKey = toUtcDateKey(row.date);
        if (!dateKey) continue;
        if (!dateAgg.has(dateKey)) {
          dateAgg.set(dateKey, {
            percent: 0,
            photoUrls: [],
            seenPhotos: new Set(),
          });
        }
        const bucketDate = dateAgg.get(dateKey);
        bucketDate.percent += Number(row.progressPercent || 0) * wRatio;
        appendUniquePhotos(
          bucketDate.photoUrls,
          bucketDate.seenPhotos,
          row.photoUrls,
        );
      }
    }
  }

  const sortedDateKeys = Array.from(dateAgg.keys()).sort();
  const entries = [];
  let runningTotal = 0;

  for (const dateKey of sortedDateKeys) {
    const info = dateAgg.get(dateKey);
    let pct = Math.max(0, info.percent);
    if (runningTotal + pct > 100) {
      pct = Math.max(0, 100 - runningTotal);
    }
    runningTotal += pct;
    entries.push({
      date: utcDateFromKey(dateKey),
      progressPercent: Math.round(pct * 10000) / 10000,
      photoUrls: info.photoUrls,
    });
  }

  return {
    entries,
    source: "SUBCON",
    isSubconMapped: true,
  };
}

function isRabItemCoveredByUnlockedSubcon(context, projectId, rabItemId) {
  if (!context || !projectId || !rabItemId) return false;
  const bucket = context.byProject?.get(projectId);
  return Boolean(bucket?.subconMappedRabIds?.has(rabItemId));
}

/**
 * Susun ringkasan bobot harian dan akumulasi kumulatif sejajar array `days`.
 */
function buildDailySummary(days = [], items = []) {
  const leafBreakdowns = [];
  for (const item of items || []) {
    if (item?.hasChildren) continue;
    const map = new Map();
    for (const bd of item.dailyBreakdown || []) {
      map.set(bd.dayNumber, bd);
    }
    leafBreakdowns.push(map);
  }

  let runningWeight = 0;
  return (days || []).map((day) => {
    let dailyRaw = 0;
    let itemCount = 0;
    let photoCount = 0;

    for (const map of leafBreakdowns) {
      const bd = map.get(day.dayNumber);
      if (!bd) continue;
      dailyRaw += Number(bd.bobot || 0);
      const photosLen = Array.isArray(bd.photoUrls) ? bd.photoUrls.length : 0;
      const hasActivity = Boolean(
        bd.hasProgress || Number(bd.progress || 0) > 0 || photosLen > 0,
      );
      if (hasActivity) itemCount += 1;
      photoCount += photosLen;
    }

    runningWeight += dailyRaw;
    return {
      dayNumber: day.dayNumber,
      date: day.date,
      dateKey: toUtcDateKey(day.date),
      dailyWeight: Math.round(dailyRaw * 100) / 100,
      cumulativeWeight: Math.min(
        100,
        Math.max(0, Math.round(runningWeight * 100) / 100),
      ),
      itemCount,
      photoCount,
    };
  });
}

module.exports = {
  UNLOCKED_SPK_STATUSES,
  loadEffectiveProgressContext,
  resolveEffectiveDailyProgress,
  isRabItemCoveredByUnlockedSubcon,
  buildDailySummary,
};
