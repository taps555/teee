export function buildParentNameMap(items = []) {
  const map = new Map();
  for (const item of items) {
    if (item?.hasChildren && item.rabItemId) {
      map.set(item.rabItemId, item.name || "");
    }
  }
  return map;
}

export function matchesJoinOpnameSearch(item, rawQuery, parentNameMap = null) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return true;

  const fields = [
    item?.name,
    item?.groupName,
    item?.contractorName,
    item?.spkNumber,
    item?.workCategoryCode,
    item?.workCategoryName,
    item?.originalWorkCategoryCode,
    item?.workSubCategoryCode,
    item?.workSubCategoryName,
    item?.workSubCategory?.code,
    item?.workSubCategory?.name,
    parentNameMap && item?.parentRabItemId
      ? parentNameMap.get(item.parentRabItemId)
      : "",
  ];

  return fields.some((val) => val && String(val).toLowerCase().includes(q));
}

export function filterBreakdownItemsBySearch(items = [], rawQuery = "") {
  const q = String(rawQuery || "").trim();
  if (!q) return items;

  const parentNameMap = buildParentNameMap(items);
  const matchingLeafIds = new Set();
  const visibleParentIds = new Set();

  for (const item of items) {
    if (item?.hasChildren) continue;
    if (matchesJoinOpnameSearch(item, q, parentNameMap)) {
      const id = item.itemKey || item.rabItemId;
      if (id) matchingLeafIds.add(id);
      if (item.parentRabItemId) visibleParentIds.add(item.parentRabItemId);
    }
  }

  return items.filter((item) => {
    if (item?.hasChildren) {
      return visibleParentIds.has(item.rabItemId);
    }
    const id = item.itemKey || item.rabItemId;
    return Boolean(id && matchingLeafIds.has(id));
  });
}
