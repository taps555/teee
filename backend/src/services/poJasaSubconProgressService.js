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

function getContractWorkScopes(contract) {
  if (Array.isArray(contract?.snapshot?.workScope)) {
    return contract.snapshot.workScope;
  }
  if (Array.isArray(contract?.snapshot?.documentSnapshot?.workScope)) {
    return contract.snapshot.documentSnapshot.workScope;
  }
  return [];
}

/**
 * Cocokkan daftar SPK Subcon bertanda tangan terhadap sebuah PO Jasa.
 */
function matchSignedSpkContractsForPo(
  signedContracts = [],
  { poId = null, poItems = [], allowScopeFallbackWhenNoPoItems = false } = {},
) {
  const activePoItemIds = new Set(
    (poItems || []).filter((it) => !it?.isRejected && it?.id).map((it) => it.id),
  );
  const activeRabItemIds = new Set(
    (poItems || []).filter((it) => !it?.isRejected && it?.rabItemId).map((it) => it.rabItemId),
  );
  const hasSpecificPoItems = activePoItemIds.size > 0;
  const matched = [];

  for (const contract of signedContracts) {
    const scopes = getContractWorkScopes(contract);
    const matchedScopes = hasSpecificPoItems
      ? scopes.filter(
          (s) =>
            (s?.poJasaItemId && activePoItemIds.has(s.poJasaItemId)) ||
            (poId && s?.poId && s.poId === poId) ||
            (!s?.poJasaItemId && s?.rabItemId && activeRabItemIds.has(s.rabItemId)),
        )
      : allowScopeFallbackWhenNoPoItems
        ? scopes
        : poId
          ? scopes.filter((s) => s?.poId && s.poId === poId)
          : [];

    if (matchedScopes.length > 0) {
      matched.push({ contract, matchedScopes });
    }
  }

  return matched;
}

/**
 * Sisipkan array `dailyProgressSubcon` serta status SPK Subcon bertanda tangan
 * (`hasSignedSpk`, `signedSpkNumbers`) ke setiap PO Jasa.
 */
async function attachSubconProgressToPos(prisma, posOrSingle) {
  if (!posOrSingle) {
    return posOrSingle;
  }

  const isArray = Array.isArray(posOrSingle);
  const pos = (isArray ? posOrSingle : [posOrSingle]).filter(Boolean);
  if (pos.length === 0) return posOrSingle;

  const poItemIds = [];
  const projectIds = [];
  let hasAnyJasaPo = false;

  for (const po of pos) {
    if (!isPoJasa(po)) continue;
    hasAnyJasaPo = true;
    const poProjectId = po.projectId || po.project?.id || null;
    if (poProjectId) projectIds.push(poProjectId);
    if (Array.isArray(po.items)) {
      for (const item of po.items) {
        if (item?.id) poItemIds.push(item.id);
      }
    }
  }

  if (!hasAnyJasaPo) return posOrSingle;

  const uniquePoItemIds = Array.from(new Set(poItemIds));
  const uniqueProjectIds = Array.from(new Set(projectIds));

  const [progressRows, signedContracts] = await Promise.all([
    uniquePoItemIds.length > 0 && prisma?.dailyProgressSubcon?.findMany
      ? prisma.dailyProgressSubcon.findMany({
          where: {
            poJasaItemId: { in: uniquePoItemIds },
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
        })
      : [],
    uniqueProjectIds.length > 0 && prisma?.spkContract?.findMany
      ? prisma.spkContract.findMany({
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
        })
      : [],
  ]);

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

  const signedByProject = new Map();
  for (const contract of signedContracts) {
    const pid = contract.projectId;
    if (!pid) continue;
    if (!signedByProject.has(pid)) signedByProject.set(pid, []);
    signedByProject.get(pid).push(contract);
  }

  for (const po of pos) {
    if (!isPoJasa(po)) continue;
    if (Array.isArray(po.items)) {
      po.items = po.items.map((item) => ({
        ...item,
        dailyProgressSubcon: byPoItemId.get(item.id) || [],
      }));
    }
    const poProjectId = po.projectId || po.project?.id || null;
    const matched = matchSignedSpkContractsForPo(
      poProjectId ? signedByProject.get(poProjectId) || [] : [],
      {
        poId: po.id || null,
        poItems: Array.isArray(po.items) ? po.items : [],
      },
    );
    po.hasSignedSpk = matched.length > 0;
    po.signedSpkNumbers = matched
      .map((m) => m.contract.spkNumber)
      .filter(Boolean);
  }

  return posOrSingle;
}

/**
 * Hitung plafon DP SPK Subcon yang berlaku untuk suatu PO Jasa berdasarkan SPK Subcon
 * yang sudah berstatus DITANDATANGANI / SELESAI.
 * Jika 1 SPK mencakup beberapa PO, kuota DP dihitung proporsional terhadap nilai item PO
 * yang terdaftar dalam workScope SPK tersebut.
 */
async function resolveSignedSpkDpPlafon(prisma, { projectId = null, poId = null, poItems = [], safeTotalTagihan = 0 } = {}) {
  if (!projectId || !prisma?.spkContract?.findMany) {
    return { dpPlafon: 0, hasSignedSpk: false, signedSpkNumbers: [] };
  }

  const signedContracts = await prisma.spkContract.findMany({
    where: {
      projectId,
      type: "SUBCON",
      status: { in: UNLOCKED_SPK_STATUSES },
    },
    select: {
      id: true,
      spkNumber: true,
      status: true,
      contractValue: true,
      dpMode: true,
      dpPercent: true,
      dpAmount: true,
      snapshot: true,
    },
  });

  if (signedContracts.length === 0) {
    return { dpPlafon: 0, hasSignedSpk: false, signedSpkNumbers: [] };
  }

  const hasSpecificPoItems = (poItems || []).some((it) => !it?.isRejected && it?.id);
  const matchedEntries = matchSignedSpkContractsForPo(signedContracts, {
    poId,
    poItems,
    allowScopeFallbackWhenNoPoItems: true,
  });

  let rawDpPlafon = 0;
  const signedSpkNumbers = [];
  const matchedContractCount = matchedEntries.length;

  for (const { contract, matchedScopes } of matchedEntries) {
    if (contract.spkNumber) signedSpkNumbers.push(contract.spkNumber);

    const contractDp = Math.max(
      0,
      Number(
        contract.dpAmount ||
          contract.snapshot?.dpAmount ||
          contract.snapshot?.documentSnapshot?.dpAmount ||
          0,
      ),
    );
    const contractValue = Math.max(
      0,
      Number(
        contract.contractValue ||
          contract.snapshot?.contractValue ||
          contract.snapshot?.documentSnapshot?.contractValue ||
          0,
      ),
    );
    if (contractDp <= 0 || contractValue <= 0) continue;

    const spkDpRatio = Math.min(1, contractDp / contractValue);
    if (hasSpecificPoItems) {
      const matchedScopeValue = matchedScopes.reduce((sum, s) => {
        const val = Math.max(
          0,
          Number(s?.totalPrice ?? Number(s?.volume || 0) * Number(s?.unitPrice || 0)),
        );
        return sum + val;
      }, 0);
      rawDpPlafon += matchedScopeValue * spkDpRatio;
    } else {
      rawDpPlafon += safeTotalTagihan * spkDpRatio;
    }
  }

  const dpPlafon = Math.min(safeTotalTagihan, Math.round(rawDpPlafon));
  return {
    dpPlafon,
    hasSignedSpk: matchedContractCount > 0,
    signedSpkNumbers,
  };
}

/**
 * Hitung akumulasi progress Join Opname Subcon & plafon pembayaran untuk suatu PO Jasa.
 * Rumus Opsi B (saat ada DP dari SPK Subcon yang sudah DITANDATANGANI):
 *   maxPlafonBayar = dpPlafon + Progress% * (totalTagihan - dpPlafon)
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

  const poItems = (Array.isArray(po?.items) ? po.items : []).filter((it) => !it?.isRejected);
  if (poItems.length > 0 && prisma?.dailyProgressSubcon?.findMany) {
    const poItemIds = Array.from(
      new Set(poItems.map((it) => it?.id).filter(Boolean)),
    );
    const [rows, dpInfo] = await Promise.all([
      poItemIds.length > 0
        ? prisma.dailyProgressSubcon.findMany({
            where: {
              poJasaItemId: { in: poItemIds },
              spkContract: { status: { in: UNLOCKED_SPK_STATUSES } },
            },
            select: {
              poJasaItemId: true,
              progressPercent: true,
            },
          })
        : [],
      resolveSignedSpkDpPlafon(prisma, {
        projectId: resolvedProjectId,
        poId: po?.id || null,
        poItems,
        safeTotalTagihan,
      }),
    ]);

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
    const dpPlafon = dpInfo.dpPlafon || 0;
    const remainingPoolAfterDp = Math.max(0, safeTotalTagihan - dpPlafon);
    const progressPlafon =
      safeTotalTagihan > 0
        ? Math.round(ratio * remainingPoolAfterDp)
        : Math.round(weightedAchievedValue);
    const maxPlafonBayar = Math.min(safeTotalTagihan, dpPlafon + progressPlafon);
    const sisaPlafonBayar = Math.max(0, maxPlafonBayar - safeTotalTerbayar);

    return {
      progressJoPercent,
      totalTagihan: safeTotalTagihan,
      dpPlafon,
      progressPlafon,
      maxPlafonBayar,
      totalTerbayar: safeTotalTerbayar,
      sisaPlafonBayar,
      hasSignedSpk: dpInfo.hasSignedSpk,
      signedSpkNumbers: dpInfo.signedSpkNumbers,
    };
  }

  // Fallback jika pembayaran jasa tidak terkait ke item PO secara spesifik
  if (!resolvedProjectId) {
    return {
      progressJoPercent: 100,
      totalTagihan: safeTotalTagihan,
      dpPlafon: 0,
      progressPlafon: safeTotalTagihan,
      maxPlafonBayar: safeTotalTagihan,
      totalTerbayar: safeTotalTerbayar,
      sisaPlafonBayar: Math.max(0, safeTotalTagihan - safeTotalTerbayar),
      hasSignedSpk: false,
      signedSpkNumbers: [],
    };
  }

  if (
    !prisma?.spkContract?.findMany ||
    !prisma?.dailyProgressSubcon?.findMany
  ) {
    return {
      progressJoPercent: 0,
      totalTagihan: safeTotalTagihan,
      dpPlafon: 0,
      progressPlafon: 0,
      maxPlafonBayar: 0,
      totalTerbayar: safeTotalTerbayar,
      sisaPlafonBayar: 0,
      hasSignedSpk: false,
      signedSpkNumbers: [],
    };
  }

  const signedContracts = await prisma.spkContract.findMany({
    where: {
      projectId: resolvedProjectId,
      type: "SUBCON",
      status: { in: UNLOCKED_SPK_STATUSES },
    },
    select: { id: true, spkNumber: true, contractValue: true, dpAmount: true, snapshot: true },
  });

  if (signedContracts.length === 0) {
    return {
      progressJoPercent: 0,
      totalTagihan: safeTotalTagihan,
      dpPlafon: 0,
      progressPlafon: 0,
      maxPlafonBayar: 0,
      totalTerbayar: safeTotalTerbayar,
      sisaPlafonBayar: 0,
      hasSignedSpk: false,
      signedSpkNumbers: [],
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
  let totalSignedContractValue = 0;
  let totalSignedDpAmount = 0;
  const signedSpkNumbers = [];

  for (const contract of signedContracts) {
    if (contract.spkNumber) signedSpkNumbers.push(contract.spkNumber);
    totalSignedContractValue += Math.max(0, Number(contract.contractValue || 0));
    totalSignedDpAmount += Math.max(0, Number(contract.dpAmount || 0));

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
  const dpRatio = totalSignedContractValue > 0 ? Math.min(1, totalSignedDpAmount / totalSignedContractValue) : 0;
  const dpPlafon = Math.min(safeTotalTagihan, Math.round(dpRatio * safeTotalTagihan));
  const remainingPoolAfterDp = Math.max(0, safeTotalTagihan - dpPlafon);
  const progressPlafon = Math.round(ratio * remainingPoolAfterDp);
  const maxPlafonBayar = Math.min(safeTotalTagihan, dpPlafon + progressPlafon);
  const sisaPlafonBayar = Math.max(0, maxPlafonBayar - safeTotalTerbayar);

  return {
    progressJoPercent,
    totalTagihan: safeTotalTagihan,
    dpPlafon,
    progressPlafon,
    maxPlafonBayar,
    totalTerbayar: safeTotalTerbayar,
    sisaPlafonBayar,
    hasSignedSpk: true,
    signedSpkNumbers,
  };
}

module.exports = {
  attachSubconProgressToPos,
  computePoJasaSubconProgress,
};
