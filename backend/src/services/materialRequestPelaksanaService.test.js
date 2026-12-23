"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  REQUEST_STATUS,
  computeRequestItemStatus,
  computeRabRowStatus,
  computeHeaderStatus,
  serializeRequestHeader,
  pickRequestMetaForMrItem,
  buildBoard,
  createRequest,
  updateRequestDate,
  cancelRequestItems,
} = require("./materialRequestPelaksanaService");

const poItem = (qty, { rejected = false, poStatus = "APPROVED", receivedVolume = 0 } = {}) => ({
  qty,
  receivedVolume,
  isRejected: rejected,
  purchaseOrder: { status: poStatus },
});

const futureDate = (days = 2) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const pastDate = (days = 2) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

test("computeRequestItemStatus: MENUNGGU / SEBAGIAN / SELESAI / DIBATALKAN", () => {
  assert.equal(computeRequestItemStatus({ qty: 10, poItems: [] }), REQUEST_STATUS.MENUNGGU);
  assert.equal(
    computeRequestItemStatus({ qty: 10, poItems: [poItem(4)] }),
    REQUEST_STATUS.SEBAGIAN,
  );
  assert.equal(
    computeRequestItemStatus({ qty: 10, poItems: [poItem(6), poItem(4)] }),
    REQUEST_STATUS.SELESAI,
  );
  // over tetap SELESAI
  assert.equal(
    computeRequestItemStatus({ qty: 10, poItems: [poItem(12)] }),
    REQUEST_STATUS.SELESAI,
  );
  // PO REJECTED & item isRejected diabaikan
  assert.equal(
    computeRequestItemStatus({ qty: 10, poItems: [poItem(10, { poStatus: "REJECTED" })] }),
    REQUEST_STATUS.MENUNGGU,
  );
  assert.equal(
    computeRequestItemStatus({ qty: 10, poItems: [poItem(10, { rejected: true })] }),
    REQUEST_STATUS.MENUNGGU,
  );
  assert.equal(
    computeRequestItemStatus({ qty: 10, cancelledAt: new Date(), poItems: [] }),
    REQUEST_STATUS.DIBATALKAN,
  );
});

test("computeRabRowStatus agregasi status baris", () => {
  assert.equal(computeRabRowStatus([]), null);
  assert.equal(
    computeRabRowStatus([{ qty: 5, poItems: [], cancelledAt: new Date() }]),
    REQUEST_STATUS.DIBATALKAN,
  );
  assert.equal(
    computeRabRowStatus([
      { qty: 5, poItems: [poItem(5)] },
      { qty: 2, poItems: [] },
    ]),
    REQUEST_STATUS.SEBAGIAN,
  );
  assert.equal(
    computeRabRowStatus([
      { qty: 5, poItems: [poItem(5)] },
      { qty: 2, poItems: [poItem(2)] },
    ]),
    REQUEST_STATUS.SELESAI,
  );
});

test("computeHeaderStatus & serializeRequestHeader: hasAnyPo mengunci edit/cancel", () => {
  const header = {
    id: "h1",
    projectId: "p1",
    requestedByName: "Budi",
    tanggalDibutuhkan: new Date("2026-12-24"),
    createdAt: new Date(),
    items: [
      {
        id: "i1",
        headerId: "h1",
        type: "RAB",
        itemName: "Semen",
        unit: "sak",
        qty: 10,
        poItems: [poItem(4, { poStatus: "BELUM_APPROVE" })],
      },
    ],
  };
  const serialized = serializeRequestHeader(header);
  assert.equal(serialized.status, REQUEST_STATUS.SEBAGIAN);
  assert.equal(serialized.hasAnyPo, true);
  assert.equal(serialized.canEditDate, false);
  assert.equal(serialized.canCancel, false);
  assert.equal(serialized.items[0].orderedQty, 4);
  assert.equal(serialized.items[0].remainingQty, 6);
  assert.equal(serialized.items[0].status, REQUEST_STATUS.SEBAGIAN);
});

test("pickRequestMetaForMrItem memilih request aktif terbaru", () => {
  const mrItem = {
    pelaksanaRequestItems: [
      {
        id: "r-old",
        headerId: "h-old",
        type: "RAB",
        qty: 10,
        poItems: [poItem(10)],
        createdAt: new Date("2026-01-01"),
        header: { requestedByName: "A", createdAt: new Date("2026-01-01") },
      },
      {
        id: "r-new",
        headerId: "h-new",
        type: "RAB",
        qty: 5,
        poItems: [],
        createdAt: new Date("2026-02-01"),
        header: { requestedByName: "B", createdAt: new Date("2026-02-01") },
      },
    ],
  };
  const meta = pickRequestMetaForMrItem(mrItem);
  assert.equal(meta.id, "r-new");
  assert.equal(meta.status, REQUEST_STATUS.MENUNGGU);
});

test("buildBoard: mengelompokkan material per RabItem dan menandai request aktif", async () => {
  const db = {
    materialRequestItem: {
      findMany: async () => [
        {
          id: "mr1",
          rabItemId: "rab1",
          category: "BAHAN",
          itemName: "Semen",
          unit: "sak",
          estimatedVolume: 10,
          orderedVolume: 0,
          pricePerUnit: 50000,
          isCompleted: false,
          groupName: "Grup A",
          jobName: "Plesteran",
          rabItem: { id: "rab1", name: "Plesteran dinding" },
          poItems: [],
          pelaksanaRequestItems: [],
        },
        {
          id: "mr2",
          rabItemId: "rab1",
          category: "BAHAN",
          itemName: "Pasir",
          unit: "m3",
          estimatedVolume: 2,
          orderedVolume: 2,
          pricePerUnit: 300000,
          isCompleted: false,
          groupName: "Grup A",
          jobName: "Plesteran",
          rabItem: { id: "rab1", name: "Plesteran dinding" },
          poItems: [poItem(2)],
          pelaksanaRequestItems: [],
        },
        {
          id: "mr3",
          rabItemId: "rab2",
          category: "UPAH",
          itemName: "Upah",
          unit: "ls",
          estimatedVolume: 1,
          orderedVolume: 0,
          pricePerUnit: 1000,
          isCompleted: false,
          groupName: "Grup A",
          jobName: "Upah",
          rabItem: { id: "rab2", name: "Upah" },
          poItems: [],
          pelaksanaRequestItems: [],
        },
      ],
    },
    purchaseOrderItem: { findMany: async () => [] },
  };

  const board = await buildBoard("p1", { db });
  assert.equal(board.rows.length, 1);
  const row = board.rows[0];
  assert.equal(row.rabItemId, "rab1");
  assert.equal(row.rabItemName, "Plesteran dinding");
  assert.equal(row.materials.length, 2);
  assert.equal(row.totalItems, 2);
  assert.equal(row.fulfilledItems, 1);
  assert.equal(row.canRequest, true);
});

test("createRequest: qty = sisa, tanggal batch dipakai, dan menolak request aktif ganda", async () => {
  const mrItem = {
    id: "mr1",
    rabItemId: "rab1",
    category: "BAHAN",
    itemName: "Semen",
    unit: "sak",
    estimatedVolume: 10,
    pricePerUnit: 50000,
    isCompleted: false,
    groupName: "Grup A",
    jobName: "Plesteran",
    rabItem: { id: "rab1", name: "Plesteran dinding" },
    poItems: [poItem(4)],
    pelaksanaRequestItems: [],
  };
  let createdArgs = null;
  const db = {
    project: { findUnique: async () => ({ id: "p1" }) },
    materialRequestItem: { findMany: async () => [mrItem] },
    purchaseOrderItem: { findMany: async () => [] },
    materialRequestPelaksana: {
      create: async (args) => {
        createdArgs = args;
        return {
          id: "h1",
          ...args.data,
          requestedBy: null,
          items: args.data.items.create.map((it, idx) => ({
            ...it,
            id: `ri${idx}`,
            poItems: [],
          })),
        };
      },
    },
  };

  const res = await createRequest(
    {
      projectId: "p1",
      tanggalDibutuhkan: futureDate(),
      targets: [{ rabItemId: "rab1" }],
      manualItems: [],
      user: { id: "u1", name: "Budi" },
    },
    { db },
  );
  assert.equal(createdArgs.data.requestedByName, "Budi");
  assert.equal(createdArgs.data.items.create.length, 1);
  assert.equal(createdArgs.data.items.create[0].qty, 6); // 10 - 4
  assert.equal(createdArgs.data.items.create[0].type, "RAB");
  assert.equal(res.status, REQUEST_STATUS.MENUNGGU);

  // request aktif yang sama -> 409
  const mrActive = {
    ...mrItem,
    pelaksanaRequestItems: [
      {
        id: "r1",
        rabItemId: "rab1",
        materialRequestItemId: "mr1",
        qty: 6,
        poItems: [],
        cancelledAt: null,
      },
    ],
  };
  const db2 = {
    ...db,
    materialRequestItem: { findMany: async () => [mrActive] },
  };
  await assert.rejects(
    () =>
      createRequest(
        {
          projectId: "p1",
          tanggalDibutuhkan: futureDate(),
          targets: [{ rabItemId: "rab1" }],
          manualItems: [],
          user: { id: "u1", name: "Budi" },
        },
        { db: db2 },
      ),
    (err) => err.statusCode === 409,
  );
});

test("createRequest: item manual wajib tanggal & nama, tersimpan type MANUAL", async () => {
  let createdArgs = null;
  const db = {
    project: { findUnique: async () => ({ id: "p1" }) },
    materialRequestItem: { findMany: async () => [] },
    purchaseOrderItem: { findMany: async () => [] },
    materialRequestPelaksana: {
      create: async (args) => {
        createdArgs = args;
        return {
          id: "h2",
          ...args.data,
          requestedBy: null,
          items: args.data.items.create.map((it, idx) => ({ ...it, id: `ri${idx}`, poItems: [] })),
        };
      },
    },
  };

  await createRequest(
    {
      projectId: "p1",
      tanggalDibutuhkan: null,
      targets: [],
      manualItems: [
        {
          itemName: "Baut 10mm",
          qty: 50,
          unit: "pcs",
          tanggalDibutuhkan: futureDate(3),
          keterangan: "rangka",
          groupName: "Grup A",
        },
      ],
      user: { id: "u1", name: "Budi" },
    },
    { db },
  );
  assert.equal(createdArgs.data.items.create.length, 1);
  assert.equal(createdArgs.data.items.create[0].type, "MANUAL");
  assert.equal(createdArgs.data.items.create[0].itemName, "Baut 10mm");
  assert.equal(createdArgs.data.items.create[0].tanggalDibutuhkan.toISOString().slice(0, 10), futureDate(3));

  await assert.rejects(
    () =>
      createRequest(
        {
          projectId: "p1",
          targets: [],
          manualItems: [{ itemName: "Baut", qty: 1, unit: "pcs", tanggalDibutuhkan: null }],
          user: { id: "u1" },
        },
        { db },
      ),
    (err) => err.statusCode === 400,
  );
});

test("tanggal barang harus datang tidak boleh sebelum hari ini", async () => {
  const db = {
    project: { findUnique: async () => ({ id: "p1" }) },
    materialRequestItem: { findMany: async () => [] },
    purchaseOrderItem: { findMany: async () => [] },
    materialRequestPelaksana: { create: async () => { throw new Error("tidak boleh sampai create"); } },
  };

  await assert.rejects(
    () =>
      createRequest(
        {
          projectId: "p1",
          tanggalDibutuhkan: pastDate(),
          targets: [{ rabItemId: "rab1" }],
          manualItems: [],
          user: { id: "u1" },
        },
        { db },
      ),
    (err) => err.statusCode === 400 && /sebelum tanggal hari ini/i.test(err.message),
  );

  await assert.rejects(
    () =>
      createRequest(
        {
          projectId: "p1",
          tanggalDibutuhkan: null,
          targets: [],
          manualItems: [
            { itemName: "Baut", qty: 1, unit: "pcs", tanggalDibutuhkan: pastDate() },
          ],
          user: { id: "u1" },
        },
        { db },
      ),
    (err) => err.statusCode === 400 && /sebelum tanggal hari ini/i.test(err.message),
  );

  const headerNoPo = {
    id: "h1",
    projectId: "p1",
    requestedByName: "Budi",
    tanggalDibutuhkan: new Date(futureDate()),
    items: [
      {
        id: "i1",
        headerId: "h1",
        type: "RAB",
        itemName: "Semen",
        unit: "sak",
        qty: 10,
        poItems: [],
      },
    ],
  };
  await assert.rejects(
    () =>
      updateRequestDate("h1", pastDate(), {
        db: { materialRequestPelaksana: { findUnique: async () => headerNoPo } },
      }),
    (err) => err.statusCode === 400 && /sebelum tanggal hari ini/i.test(err.message),
  );
});

test("updateRequestDate & cancelRequestItems ditolak bila sudah ada PO", async () => {
  const headerWithPo = {
    id: "h1",
    projectId: "p1",
    requestedByName: "Budi",
    tanggalDibutuhkan: new Date("2026-12-24"),
    items: [
      {
        id: "i1",
        headerId: "h1",
        type: "RAB",
        itemName: "Semen",
        unit: "sak",
        qty: 10,
        tanggalDibutuhkan: new Date("2026-12-24"),
        poItems: [poItem(3)],
      },
    ],
  };
  const db = {
    materialRequestPelaksana: {
      findUnique: async () => headerWithPo,
    },
  };

  await assert.rejects(
    () => updateRequestDate("h1", "2026-12-30", { db }),
    (err) => err.statusCode === 409,
  );
  await assert.rejects(
    () => cancelRequestItems("h1", ["i1"], { db }),
    (err) => err.statusCode === 409,
  );
});
