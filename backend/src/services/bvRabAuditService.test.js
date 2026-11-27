"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeAuditSnapshot,
  projectAuditSnapshot,
  buildFieldChanges,
  assertUndoable,
  assertUndoActor,
  appendUndoRecord,
  recordBulkChanges,
  redactHistoryEntry,
  restoreSnapshot,
  recordDelete,
  recordBulkDelete,
  sortTopologically,
  restoreDeletedEntity,
} = require("./bvRabAuditService");

test("normalizes Prisma-style values into JSON-safe audit snapshots", () => {
  const snapshot = normalizeAuditSnapshot({
    id: "rab-1",
    overheadPercent: { toJSON: () => "12.50" },
    updatedAt: new Date("2026-09-26T12:00:00.000Z"),
    components: [{ coefficient: { toJSON: () => "1.250000" } }],
  });

  assert.deepEqual(snapshot, {
    id: "rab-1",
    overheadPercent: "12.50",
    components: [{ coefficient: "1.250000" }],
  });
});

test("projects snapshots to reversible BV/RAB fields only", () => {
  assert.deepEqual(
    projectAuditSnapshot({
      id: "bv-1",
      projectId: "project-1",
      name: "Dinding",
      groupId: "group-current",
      linkedRabItemId: "rab-1",
      totalVolume: { toJSON: () => "8.0000" },
      breakdowns: [],
    }, "BV_ITEM"),
    {
      id: "bv-1",
      projectId: "project-1",
      name: "Dinding",
      keterangan: null,
      paymentUnit: null,
      sourceJobTypeId: null,
      isHeaderOnly: null,
      groupId: "group-current",
      parentBvItemId: null,
      workCategoryId: null,
      workSubCategoryId: null,
      totalVolume: "8.0000",
      ecommerceLink: null,
      disciplineLabel: null,
      order: null,
      linkedRabItemId: "rab-1",
      linkedGroupId: null,
      nameEcommerceLink: null,
      breakdowns: [],
    },
  );
});

test("builds readable field changes and ignores technical timestamps", () => {
  assert.deepEqual(
    buildFieldChanges(
      {
        totalVolume: "10.0000",
        parentBvItemId: null,
        updatedAt: "before",
        breakdowns: [{ id: "a", subTotal: "10.0000" }],
      },
      {
        totalVolume: "15.0000",
        parentBvItemId: "parent-1",
        updatedAt: "after",
        breakdowns: [{ id: "b", subTotal: "15.0000" }],
      },
    ),
    [
      { field: "breakdowns", before: [{ id: "a", subTotal: "10.0000" }], after: [{ id: "b", subTotal: "15.0000" }] },
      { field: "parentBvItemId", before: null, after: "parent-1" },
      { field: "totalVolume", before: "10.0000", after: "15.0000" },
    ],
  );
});

test("allows only latest successful reversible history entry to be undone", () => {
  assert.doesNotThrow(() => assertUndoable({
    action: "UPDATE",
    status: "APPLIED",
    beforeData: { id: "bv-1" },
    afterData: { id: "bv-1", totalVolume: "12" },
    id: "history-latest",
  }, { latestAppliedId: "history-latest" }));

  assert.throws(
    () => assertUndoable({ action: "UPDATE", status: "UNDONE", beforeData: { id: "bv-1" }, afterData: { id: "bv-1" }, id: "h1" }, { latestAppliedId: "h1" }),
    /sudah dibatalkan/i,
  );
  assert.throws(
    () => assertUndoable({ action: "UPDATE", status: "APPLIED", beforeData: { id: "bv-1" }, afterData: { id: "bv-1" }, id: "older" }, { latestAppliedId: "latest" }),
    /perubahan terbaru/i,
  );
  assert.throws(
    () => assertUndoable({ action: "SYNC", status: "APPLIED", beforeData: null, id: "h2" }, { latestAppliedId: "h2" }),
    /tidak dapat dibatalkan/i,
  );
});

test("allows Undo only when a recorded actor exactly matches the requester", () => {
  const entry = { actorId: "user-1" };
  assert.doesNotThrow(() => assertUndoActor(entry, "user-1"));
  assert.throws(() => assertUndoActor(entry, "user-2"), /pembuat perubahan/i);
  assert.throws(() => assertUndoActor({ actorId: null }, "user-1"), /tanpa identitas pembuat/i);
  assert.throws(() => assertUndoActor(entry, null), /pembuat perubahan/i);
});

test("writes an UNDO history row without making it reversible", async () => {
  let created;
  const tx = {
    bvRabChangeHistory: {
      create: async ({ data }) => {
        created = data;
        return { id: "undo-1", ...data };
      },
    },
  };
  await appendUndoRecord(
    tx,
    { projectId: "project-1", entityType: "BV_ITEM", entityId: "bv-1", itemName: "Dinding" },
    { id: "bv-1", projectId: "project-1", name: "Dinding", totalVolume: "12", breakdowns: [] },
    { id: "bv-1", projectId: "project-1", name: "Dinding", totalVolume: "10", breakdowns: [] },
    { user: { userId: "user-1", name: "Rina", role: "PERENCANA" } },
  );

  assert.equal(created.action, "UNDO");
  assert.equal(created.status, "APPLIED");
  assert.equal(created.actorId, "user-1");
  assert.throws(
    () => assertUndoable({ ...created, id: "undo-1" }, { latestAppliedId: "undo-1" }),
    /tidak dapat dibatalkan/i,
  );
});

test("restores only changed RAB fields and protects selling values for non-super-admin", async () => {
  let updateArgs;
  const db = {
    rabItem: {
      update: async (args) => {
        updateArgs = args;
        return { ...args.data, id: args.where.id, components: [] };
      },
    },
  };

  await restoreSnapshot(
    db,
    "RAB_ITEM",
    {
      id: "rab-1",
      rapUnitPrice: "100",
      rapTotalPrice: "200",
      rabUnitPrice: "999",
      rabTotalPrice: "1998",
      overheadPercent: "10",
      volume: "2",
      components: [],
    },
    ["rapUnitPrice", "rapTotalPrice", "rabUnitPrice", "rabTotalPrice"],
    "PERENCANA",
  );

  assert.deepEqual(updateArgs.data, {
    rapUnitPrice: "100",
    rapTotalPrice: "200",
    rabUnitPrice: 110,
    rabTotalPrice: 220,
  });
});

test("records every changed item in one bulk transaction", async () => {
  const created = [];
  const db = {
    bvRabChangeHistory: {
      create: async ({ data }) => {
        created.push(data);
        return data;
      },
    },
  };
  const common = { entityType: "RAB_ITEM", projectId: "project-1", req: { user: { userId: "u-1" } } };
  const result = await recordBulkChanges(db, [
    { ...common, entityId: "rab-1", beforeData: { id: "rab-1", projectId: "project-1", rapUnitPrice: "10", components: [] }, afterData: { id: "rab-1", projectId: "project-1", rapUnitPrice: "20", components: [] } },
    { ...common, entityId: "rab-2", beforeData: { id: "rab-2", projectId: "project-1", rapUnitPrice: "30", components: [] }, afterData: { id: "rab-2", projectId: "project-1", rapUnitPrice: "40", components: [] } },
  ]);

  assert.equal(result.length, 2);
  assert.equal(created.length, 2);
  assert.deepEqual(created.map((entry) => entry.entityId), ["rab-1", "rab-2"]);
  assert.ok(created.every((entry) => entry.action === "BULK_UPDATE"));
});

test("redacts RAB selling snapshots and changes outside OWNER", () => {
  const entry = {
    entityType: "RAB_ITEM",
    beforeData: { rapUnitPrice: "100", rabUnitPrice: "120", rabTotalPrice: "240" },
    afterData: { rapUnitPrice: "110", rabUnitPrice: "132", rabTotalPrice: "264" },
    changes: [
      { field: "rapUnitPrice", before: "100", after: "110" },
      { field: "rabUnitPrice", before: "120", after: "132" },
      { field: "rabTotalPrice", before: "240", after: "264" },
    ],
  };

  const redacted = redactHistoryEntry(entry, "PERENCANA");
  assert.deepEqual(redacted.beforeData, { rapUnitPrice: "100" });
  assert.deepEqual(redacted.afterData, { rapUnitPrice: "110" });
  assert.deepEqual(redacted.changes, [{ field: "rapUnitPrice", before: "100", after: "110" }]);
});

test("records DELETE action with beforeData snapshot and allows undo/restore", async () => {
  let createdRecord;
  const db = {
    bvRabChangeHistory: {
      create: async ({ data }) => {
        createdRecord = data;
        return { id: "hist-del-1", ...data };
      },
    },
  };

  const fullBvItem = {
    id: "bv-del-1",
    projectId: "proj-1",
    name: "Pasangan Bata",
    totalVolume: "25.0000",
    breakdowns: [{ panjang: "5", lebar: "5", tinggi: "1" }],
  };

  const record = await recordDelete(db, {
    entityType: "BV_ITEM",
    entityId: fullBvItem.id,
    projectId: fullBvItem.projectId,
    itemName: fullBvItem.name,
    beforeData: fullBvItem,
    req: { user: { userId: "user-1", name: "Budi", role: "PERENCANA" } },
  });

  assert.equal(record.action, "DELETE");
  assert.equal(record.status, "APPLIED");
  assert.equal(record.itemName, "Pasangan Bata");
  assert.ok(record.beforeData);
  assert.deepEqual(record.afterData, {});

  // Verifikasi assertUndoable mengizinkan DELETE
  assert.doesNotThrow(() => assertUndoable(record));

  // Verifikasi restoreDeletedEntity
  let restoredData;
  const mockDb = {
    rabGroup: { findUnique: async () => null },
    bvItem: {
      findUnique: async () => null,
      create: async ({ data }) => {
        restoredData = data;
        return { id: fullBvItem.id, ...data };
      },
    },
  };

  const restored = await restoreDeletedEntity(mockDb, "BV_ITEM", record.beforeData, "PERENCANA");
  assert.equal(restored.name, "Pasangan Bata");
  assert.equal(restoredData.breakdowns.create.length, 1);
});

test("sortTopologically ensures parents come before children", () => {
  const items = [
    { id: "child-2", parentId: "parent-1" },
    { id: "grandchild", parentId: "child-1" },
    { id: "parent-1", parentId: null },
    { id: "child-1", parentId: "parent-1" },
  ];
  const sorted = sortTopologically(items, "parentId");
  const idIndices = new Map(sorted.map((item, idx) => [item.id, idx]));

  assert.ok(idIndices.get("parent-1") < idIndices.get("child-1"));
  assert.ok(idIndices.get("parent-1") < idIndices.get("child-2"));
  assert.ok(idIndices.get("child-1") < idIndices.get("grandchild"));
});

test("records BULK_DELETE in 1 history point and restores all items with hierarchy and links intact", async () => {
  let createdHistory;
  const db = {
    bvRabChangeHistory: {
      create: async ({ data }) => {
        createdHistory = data;
        return { id: "hist-bulk-1", ...data };
      },
    },
  };

  const parentRab = {
    id: "rab-parent",
    projectId: "proj-1",
    name: "Pekerjaan Dinding",
    isHeaderOnly: true,
    parentId: null,
    paymentUnit: "Ls",
    volume: "1",
    components: [],
  };

  const childRab = {
    id: "rab-child",
    projectId: "proj-1",
    name: "Pasangan Bata Ringan",
    isHeaderOnly: false,
    parentId: "rab-parent",
    paymentUnit: "m2",
    volume: "25",
    components: [{ name: "Semen", unit: "sak", section: "BAHAN", coefficient: "1", unitPrice: "50000", lineTotal: "50000" }],
    linkedBvItemId: "bv-child-1",
  };

  const record = await recordBulkDelete(db, {
    entityType: "RAB_ITEM",
    projectId: "proj-1",
    itemName: "Pekerjaan Dinding (dan 1 sub-item)",
    items: [childRab, parentRab], // sengaja dibalik untuk cek sortTopologically
    req: { user: { userId: "user-1", name: "Budi", role: "PERENCANA" } },
  });

  assert.equal(record.action, "BULK_DELETE");
  assert.equal(record.status, "APPLIED");
  assert.equal(record.beforeData.items.length, 2);
  assert.equal(record.beforeData.items[0].id, "rab-parent"); // Parent harus duluan
  assert.equal(record.beforeData.items[1].id, "rab-child");

  // Verifikasi restore
  const createdDbItems = [];
  let updatedBvItem = null;
  const mockDb = {
    rabGroup: { findUnique: async () => null },
    workCategory: { findUnique: async () => null },
    workSubCategory: { findUnique: async () => null },
    jobType: { findUnique: async () => null },
    rabItem: {
      findUnique: async ({ where }) => {
        const found = createdDbItems.find((it) => it.id === where.id);
        return found ? { id: found.id } : null;
      },
      create: async ({ data }) => {
        createdDbItems.push(data);
        return { id: data.id, ...data };
      },
    },
    bvItem: {
      findUnique: async ({ where }) => {
        if (where.id === "bv-child-1") return { id: "bv-child-1", linkedRabItemId: null };
        return null;
      },
      update: async ({ where, data }) => {
        updatedBvItem = { id: where.id, ...data };
        return updatedBvItem;
      },
    },
  };

  const restoredResult = await restoreDeletedEntity(mockDb, "RAB_ITEM", record.beforeData, "PERENCANA");
  assert.equal(restoredResult.count, 2);
  assert.equal(createdDbItems.length, 2);

  // Pastikan child mempertahankan parentId dan BUKAN null!
  const restoredChild = createdDbItems.find((it) => it.id === "rab-child");
  assert.equal(restoredChild.parentId, "rab-parent");
  assert.equal(restoredChild.isHeaderOnly, false);

  // Pastikan linkedBvItemId terhubung kembali ke BV item asalnya!
  assert.ok(updatedBvItem);
  assert.equal(updatedBvItem.id, "bv-child-1");
  assert.equal(updatedBvItem.linkedRabItemId, "rab-child");
});

test("records RAB_GROUP delete and restores group along with all its BV and RAB items", async () => {
  let createdHistory;
  const db = {
    bvRabChangeHistory: {
      create: async ({ data }) => {
        createdHistory = data;
        return { id: "hist-group-1", ...data };
      },
    },
  };

  const groupData = {
    id: "grp-1",
    projectId: "proj-1",
    name: "PEKERJAAN PERSIAPAN",
    reference: "1",
    order: 0,
    parentId: null,
  };

  const bvItemData = {
    id: "bv-in-grp",
    projectId: "proj-1",
    name: "Pembersihan Lahan",
    groupId: "grp-1",
    totalVolume: "100",
    breakdowns: [{ keterangan: "area", subTotal: "100" }],
  };

  const rabItemData = {
    id: "rab-in-grp",
    projectId: "proj-1",
    name: "Pembersihan Lahan",
    groupId: "grp-1",
    volume: "100",
    paymentUnit: "m2",
    components: [],
  };

  const record = await recordDelete(db, {
    entityType: "RAB_GROUP",
    entityId: groupData.id,
    projectId: groupData.projectId,
    itemName: `Group "${groupData.name}"`,
    beforeData: {
      groups: [groupData],
      bvItems: [bvItemData],
      rabItems: [rabItemData],
    },
    req: { user: { userId: "user-1", name: "Budi", role: "PERENCANA" } },
  });

  assert.equal(record.action, "DELETE");
  assert.equal(record.entityType, "RAB_GROUP");
  assert.equal(record.status, "APPLIED");
  assert.equal(record.beforeData.groups.length, 1);
  assert.equal(record.beforeData.bvItems.length, 1);
  assert.equal(record.beforeData.rabItems.length, 1);

  // Verifikasi restore
  let createdGroup = null;
  let reattachedBv = null;
  let createdRabItem = null;

  const mockDb = {
    rabGroup: {
      findUnique: async ({ where }) => {
        if (createdGroup && createdGroup.id === where.id) return { id: createdGroup.id };
        return null;
      },
      create: async ({ data }) => {
        createdGroup = data;
        return data;
      },
    },
    bvItem: {
      findUnique: async ({ where }) => {
        // Simulasikan BV item masih ada di DB tapi statusnya groupId = null (BV tanpa Group)
        if (where.id === "bv-in-grp") {
          return { id: "bv-in-grp", groupId: null };
        }
        return null;
      },
      update: async ({ where, data }) => {
        reattachedBv = { id: where.id, ...data };
        return reattachedBv;
      },
    },
    rabItem: {
      findUnique: async () => null,
      create: async ({ data }) => {
        createdRabItem = data;
        return data;
      },
    },
    workCategory: { findUnique: async () => null },
    workSubCategory: { findUnique: async () => null },
    jobType: { findUnique: async () => null },
  };

  const restored = await restoreDeletedEntity(mockDb, "RAB_GROUP", record.beforeData, "PERENCANA");
  assert.equal(restored.name, "PEKERJAAN PERSIAPAN");
  assert.equal(restored.groupsCount, 1);
  assert.equal(restored.bvCount, 1);
  assert.equal(restored.rabCount, 1);

  // Pastikan grup dibuat kembali dengan id dan nama asli
  assert.ok(createdGroup);
  assert.equal(createdGroup.id, "grp-1");
  assert.equal(createdGroup.name, "PEKERJAAN PERSIAPAN");

  // Pastikan BV item yang tadinya tanpa group kini ditempelkan kembali ke grp-1!
  assert.ok(reattachedBv);
  assert.equal(reattachedBv.id, "bv-in-grp");
  assert.equal(reattachedBv.groupId, "grp-1");

  // Pastikan RAB item dibuat kembali di bawah grp-1
  assert.ok(createdRabItem);
  assert.equal(createdRabItem.id, "rab-in-grp");
  assert.equal(createdRabItem.groupId, "grp-1");
});

test("keeps RAB selling snapshots, changes, and restore values for ADMIN like OWNER", async () => {
  const entry = {
    entityType: "RAB_ITEM",
    beforeData: { rapUnitPrice: "100", rabUnitPrice: "120", rabTotalPrice: "240" },
    afterData: { rapUnitPrice: "110", rabUnitPrice: "150", rabTotalPrice: "300" },
    changes: [
      { field: "rapUnitPrice", before: "100", after: "110" },
      { field: "rabUnitPrice", before: "120", after: "150" },
      { field: "rabTotalPrice", before: "240", after: "300" },
    ],
  };

  const visibleToAdmin = redactHistoryEntry(entry, "ADMIN");
  assert.deepEqual(visibleToAdmin.beforeData, entry.beforeData);
  assert.deepEqual(visibleToAdmin.afterData, entry.afterData);
  assert.deepEqual(visibleToAdmin.changes, entry.changes);

  let updateArgs;
  const db = {
    rabItem: {
      update: async (args) => {
        updateArgs = args;
        return { ...args.data, id: args.where.id, components: [] };
      },
    },
  };

  await restoreSnapshot(
    db,
    "RAB_ITEM",
    {
      id: "rab-1",
      rapUnitPrice: "100",
      rapTotalPrice: "200",
      rabUnitPrice: "999",
      rabTotalPrice: "1998",
      overheadPercent: "10",
      volume: "2",
      components: [],
    },
    ["rapUnitPrice", "rapTotalPrice", "rabUnitPrice", "rabTotalPrice"],
    "ADMIN",
  );

  assert.deepEqual(updateArgs.data, {
    rapUnitPrice: "100",
    rapTotalPrice: "200",
    rabUnitPrice: "999",
    rabTotalPrice: "1998",
  });
});
