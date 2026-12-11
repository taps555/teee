"use strict";

const normText = (s) => String(s || "").trim().toLowerCase();

/**
 * Resolve nilai RAP (qty & harga satuan) untuk satu item PO Jasa
 * dari relasi RabItem atau komponen UPAH di dalamnya.
 */
function resolvePoJasaItemRap(item, rabItem) {
  if (!rabItem) return { rapQty: null, rapPrice: null };
  if (item?.isBorongan) {
    const rapQty = Number(rabItem.volume || 0);
    const rapUnitPrice = Number(rabItem.rapUnitPrice || 0);
    const rapPrice = rapUnitPrice > 0 ? rapUnitPrice : Number(rabItem.rabUnitPrice || 0);
    const rapTotalRaw = Number(rabItem.rapTotalPrice || 0);
    const rapTotal = rapTotalRaw > 0 ? rapTotalRaw : rapQty * rapPrice;
    return { rapQty, rapPrice, rapTotal };
  }
  const descNorm = normText(item?.description);
  const upahComps = (rabItem.components || []).filter((c) => c.section === "UPAH");
  const matchedComp = upahComps.find((c) => {
    const labelWithJob = normText(`${c.name} (${rabItem.name})`);
    const compOnly = normText(c.name);
    return descNorm === labelWithJob || descNorm === compOnly;
  });
  if (matchedComp) {
    return {
      rapQty: Number(matchedComp.coefficient || 0) * Number(rabItem.volume || 0),
      rapPrice: Number(matchedComp.unitPrice || 0),
    };
  }
  const rapUnitPrice = Number(rabItem.rapUnitPrice || 0);
  const rabUnitPrice = Number(rabItem.rabUnitPrice || 0);
  return {
    rapQty: Number(rabItem.volume || 0),
    rapPrice: rapUnitPrice > 0 ? rapUnitPrice : rabUnitPrice,
  };
}

function buildBundledComponentsSummary(rabItem) {
  if (!rabItem || !Array.isArray(rabItem.components)) return [];
  const vol = Number(rabItem.volume || 0);
  const sectionRank = { BAHAN: 0, ALAT: 1, UPAH: 2 };
  return [...rabItem.components]
    .sort((a, b) => (sectionRank[a.section] ?? 9) - (sectionRank[b.section] ?? 9))
    .map((c) => ({
      name: c.name,
      unit: c.unit || "-",
      section: c.section,
      coefficient: Number(c.coefficient || 0),
      volume: Number((Number(c.coefficient || 0) * vol).toFixed(4)),
    }));
}

/**
 * Sisipkan rapQty, rapPrice, rapTotal (dan bundledComponents untuk borongan)
 * ke tiap item pada PO Jasa.
 */
function attachJasaRapFields(po) {
  const isJasa = po?.kategoriPO === "JASA" || Boolean(po?.jasaId);
  if (!isJasa || !Array.isArray(po?.items)) return po;
  return {
    ...po,
    items: po.items.map((it) => {
      const isBorongan = Boolean(it?.isBorongan || po?.isBorongan);
      const { rapQty, rapPrice, rapTotal } = resolvePoJasaItemRap(
        { ...it, isBorongan },
        it.rabItem,
      );
      const computedRapTotal =
        rapTotal !== undefined
          ? rapTotal
          : rapQty !== null && rapPrice !== null
            ? rapQty * rapPrice
            : null;
      return {
        ...it,
        ...(rapQty !== null ? { rapQty } : {}),
        ...(rapPrice !== null ? { rapPrice } : {}),
        ...(computedRapTotal !== null ? { rapTotal: computedRapTotal } : {}),
        ...(isBorongan ? { bundledComponents: buildBundledComponentsSummary(it.rabItem) } : {}),
      };
    }),
  };
}

/**
 * Cari apakah item PO Jasa baru bentrok dengan item PO Jasa yang masih menunggu approval.
 */
function findPendingPoJasaConflict(incomingItem, pendingPoItems) {
  const incomingDesc = normText(incomingItem?.description);
  const rawRabId = incomingItem?.rabItemId;
  const incomingRabId =
    !rawRabId || rawRabId === "null" || rawRabId === "undefined" || rawRabId === ""
      ? null
      : rawRabId;
  const incomingIsBorongan = Boolean(incomingItem?.isBorongan);

  return (pendingPoItems || []).find((p) => {
    if (p.isRejected) return false;
    if (
      p.purchaseOrder?.status &&
      !["BELUM_APPROVE", "MENUNGGU_ATASAN"].includes(p.purchaseOrder.status)
    ) {
      return false;
    }
    const pIsBorongan = Boolean(p.isBorongan || p.purchaseOrder?.isBorongan);
    if ((incomingIsBorongan || pIsBorongan) && incomingRabId && p.rabItemId && p.rabItemId === incomingRabId) {
      return true;
    }
    const sameDesc = normText(p.description) === incomingDesc;
    const sameRab = !incomingRabId || !p.rabItemId || p.rabItemId === incomingRabId;
    return sameDesc && sameRab;
  }) || null;
}

module.exports = {
  normText,
  resolvePoJasaItemRap,
  buildBundledComponentsSummary,
  attachJasaRapFields,
  findPendingPoJasaConflict,
};
