"use strict";

const UNLOCKED_SPK_STATUSES = ["DITANDATANGANI", "SELESAI"];

function clampPercent(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, num));
}

function isPoJasa(po) {
  return Boolean(po && (po.kategoriPO === "JASA" || po.jasaId));
}

/**
 * Sisipkan array `dailyProgressSubcon` (hanya dari SPK Subcon DITANDATANGANI/SELESAI)
 * ke setiap item PO Jasa pada satu atau banyak PurchaseOrder.
 */
async function attachSubconProgressToPos(prisma, posOrSingle) {
  if (!posOrSingle || !prisma?.dailyProgressSubcon?.findMany) {
    return posOrSingle;
  }

  const isArray = Array.isArray(posOrSingle);
  const pos = (isArray ? posOrSingle : [posOrSingle]).filter(Boolean);
  if (pos.length === 0) return posOrSingle;

  const poItemIds = [];
  for (const po of pos) {
    if (!isPoJasa(po) || !Array.isArray(po.items)) continue;
    for (const item of po.items) {
      if (item?.id) poItemIds.push(item.id);
    }
  }

  if (poItemIds.length === 0) return posOrSingle;

  const progressRows = await prisma.dailyProgressSubcon.findMany({
    where: {
      poJasaItemId: { in: Array.from(new Set(poItemIds)) },
      spkContract: { status: { in: UNLOCKED_SPK_STATUSES } },
    },
    select: {
      id: true,
      spkContractId: true,
      poJasaItemId: true,
      date: true,
      progressPercent: true,
    },
    orderBy: { date: "asc" },
  });

  const byPoItemId = new Map();
  for (const row of progressRows) {
    if (!byPoItemId.has(row.poJasaItemId)) {
      byPoItemId.set(row.poJasaItemId, []);
    }
    byPoItemId.get(row.poJasaItemId).push({
      id: row.id,
      spkContractId: row.spkContractId,
      poJasaItemId: row.poJasaItemId,
      date: row.date,
      progressPercent: Number(row.progressPercent || 0),
    });
  }

  for (const po of pos) {
    if (!isPoJasa(po) || !Array.isArray(po.items)) continue;
    po.items = po.items.map((item) => ({
      ...item,
      dailyProgressSubcon: byPoItemId.get(item.id) || [],
    }));
  }

  return posOrSingle;
}

/**
 * Hitung akumulasi progress Join Opname Subcon & plafon pembayaran untuk suatu PO Jasa.
 * Jika PO punya item, progres dihitung tertimbang per item PO Jasa dari `DailyProgressSubcon`
 * (SPK Subcon berstatus DITANDATANGANI/SELESAI).
 * Jika PO tidak punya item namun punya projectId, fallback ke agregat SPK Subcon proyek tsb.
 */
async function computePoJasaSubconProgress(
  prisma,
  { po = null, projectId = null, totalTagihan = 0, totalTerbayar = 0 } = {},
) {
  const safeTotalTagihan = Math.max(
    0,
    Number(totalTagihan || po?.grandTotal || po?.subTotal || 0),
  );
  const safeTotalTerbayar = Math.max(0, Number(totalTerbayar || 0));
  const resolvedProjectId = po?.projectId || projectId || null;

  const poItems = Array.isArray(po?.items) ? po.items : [];
  if (poItems.length > 0 && prisma?.dailyProgressSubcon?.findMany) {
    const poItemIds = Array.from(
      new Set(poItems.map((it) => it?.id).filter(Boolean)),
    );
    const rows =
      poItemIds.length > 0
        ? await prisma.dailyProgressSubcon.findMany({
            where: {
              poJasaItemId: { in: poItemIds },
              spkContract: { status: { in: UNLOCKED_SPK_STATUSES } },
            },
            select: {
              poJasaItemId: true,
              progressPercent: true,
            },
          })
        : [];

    const pctSumByItem = new Map();
    for (const row of rows) {
      pctSumByItem.set(
        row.poJasaItemId,
        (pctSumByItem.get(row.poJasaItemId) || 0) +
          Number(row.progressPercent || 0),
      );
    }

    let totalPoValue = 0;
    let weightedAchievedValue = 0;
    for (const item of poItems) {
      const itemTotal = Math.max(
        0,
        Number(
          item?.total ?? Number(item?.qty || 0) * Number(item?.unitPrice || 0),
        ),
      );
      const pct = clampPercent(pctSumByItem.get(item?.id) || 0);
      totalPoValue += itemTotal;
      weightedAchievedValue += itemTotal * (pct / 100);
    }

    const ratio = totalPoValue > 0 ? weightedAchievedValue / totalPoValue : 0;
    const progressJoPercent = Math.min(
      100,
      Math.max(0, Math.round(ratio * 10000) / 100),
    );
    const maxPlafonBayar =
      safeTotalTagihan > 0
        ? Math.min(safeTotalTagihan, Math.round(ratio * safeTotalTagihan))
        : Math.round(weightedAchievedValue);
    const sisaPlafonBayar = Math.max(0, maxPlafonBayar - safeTotalTerbayar);

    return {
      progressJoPercent,
      totalTagihan: safeTotalTagihan,
      maxPlafonBayar,
      totalTerbayar: safeTotalTerbayar,
      sisaPlafonBayar,
    };
  }

  // Fallback jika pembayaran jasa tidak terkait ke item PO secara spesifik
  if (!resolvedProjectId) {
    return {
      progressJoPercent: 100,
      totalTagihan: safeTotalTagihan,
      maxPlafonBayar: safeTotalTagihan,
      totalTerbayar: safeTotalTerbayar,
      sisaPlafonBayar: Math.max(0, safeTotalTagihan - safeTotalTerbayar),
    };
  }

  if (
    !prisma?.spkContract?.findMany ||
    !prisma?.dailyProgressSubcon?.findMany
  ) {
    return {
      progressJoPercent: 0,
      totalTagihan: safeTotalTagihan,
      maxPlafonBayar: 0,
      totalTerbayar: safeTotalTerbayar,
      sisaPlafonBayar: 0,
    };
  }

  const signedContracts = await prisma.spkContract.findMany({
    where: {
      projectId: resolvedProjectId,
      type: "SUBCON",
      status: { in: UNLOCKED_SPK_STATUSES },
    },
    select: { id: true, snapshot: true },
  });

  if (signedContracts.length === 0) {
    return {
      progressJoPercent: 0,
      totalTagihan: safeTotalTagihan,
      maxPlafonBayar: 0,
      totalTerbayar: safeTotalTerbayar,
      sisaPlafonBayar: 0,
    };
  }

  const rows = await prisma.dailyProgressSubcon.findMany({
    where: {
      spkContractId: { in: signedContracts.map((c) => c.id) },
    },
    select: { spkContractId: true, poJasaItemId: true, progressPercent: true },
  });

  const pctByKey = new Map();
  for (const row of rows) {
    const key = `${row.spkContractId}::${row.poJasaItemId}`;
    pctByKey.set(
      key,
      (pctByKey.get(key) || 0) + Number(row.progressPercent || 0),
    );
  }

  let totalScopeValue = 0;
  let achievedScopeValue = 0;
  for (const contract of signedContracts) {
    const scopes = Array.isArray(contract.snapshot?.workScope)
      ? contract.snapshot.workScope
      : [];
    for (const scope of scopes) {
      const poItemId = scope?.poJasaItemId || scope?.rabItemId;
      if (!poItemId) continue;
      const itemVal = Math.max(
        0,
        Number(
          scope?.totalPrice ??
            Number(scope?.volume || 0) * Number(scope?.unitPrice || 0),
        ),
      );
      const pct = clampPercent(pctByKey.get(`${contract.id}::${poItemId}`) || 0);
      totalScopeValue += itemVal;
      achievedScopeValue += itemVal * (pct / 100);
    }
  }

  const ratio = totalScopeValue > 0 ? achievedScopeValue / totalScopeValue : 0;
  const progressJoPercent = Math.min(
    100,
    Math.max(0, Math.round(ratio * 10000) / 100),
  );
  const maxPlafonBayar = Math.min(
    safeTotalTagihan,
    Math.round(ratio * safeTotalTagihan),
  );
  const sisaPlafonBayar = Math.max(0, maxPlafonBayar - safeTotalTerbayar);

  return {
    progressJoPercent,
    totalTagihan: safeTotalTagihan,
    maxPlafonBayar,
    totalTerbayar: safeTotalTerbayar,
    sisaPlafonBayar,
  };
}

module.exports = {
  attachSubconProgressToPos,
  computePoJasaSubconProgress,
};
