"use strict";

const normText = (s) => String(s || "").trim().toLowerCase();

/**
 * Resolve nilai RAP (qty & harga satuan) untuk satu item PO Jasa
 * dari relasi RabItem atau komponen UPAH di dalamnya.
 */
function resolvePoJasaItemRap(item, rabItem) {
  if (!rabItem) return { rapQty: null, rapPrice: null };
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

/**
 * Sisipkan rapQty & rapPrice ke tiap item pada PO Jasa.
 */
function attachJasaRapFields(po) {
  const isJasa = po?.kategoriPO === "JASA" || Boolean(po?.jasaId);
  if (!isJasa || !Array.isArray(po?.items)) return po;
  return {
    ...po,
    items: po.items.map((it) => {
      const { rapQty, rapPrice } = resolvePoJasaItemRap(it, it.rabItem);
      return {
        ...it,
        ...(rapQty !== null ? { rapQty } : {}),
        ...(rapPrice !== null ? { rapPrice } : {}),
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

  return (pendingPoItems || []).find((p) => {
    if (
      p.purchaseOrder?.status &&
      !["BELUM_APPROVE", "MENUNGGU_ATASAN"].includes(p.purchaseOrder.status)
    ) {
      return false;
    }
    const sameDesc = normText(p.description) === incomingDesc;
    const sameRab = !incomingRabId || !p.rabItemId || p.rabItemId === incomingRabId;
    return sameDesc && sameRab;
  }) || null;
}

module.exports = {
  normText,
  resolvePoJasaItemRap,
  attachJasaRapFields,
  findPendingPoJasaConflict,
};
