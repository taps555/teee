"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

/**
 * Simulasi logika evaluasi WHERE clause Prisma untuk scope 'my' pada Task Item.
 * Memastikan aturan bisnis:
 * "Jika pengguna (creator / created_by) mendelegasikan tugas kepada pengguna lain (assignee / assigned_to),
 * maka task tersebut hanya boleh di-render pada view 'Tugas Saya' milik assigned_to,
 * dan tidak boleh muncul pada daftar 'Tugas Saya' milik created_by."
 */
function evaluateScopeMy(task, currentUserId, currentUserRole) {
  // Kondisi 1: Ditugaskan langsung ke user ini
  if (task.assigneeId === currentUserId) return true;

  // Kondisi 2: Dibuat oleh user ini TETAPI belum/tidak dialihkan ke orang lain atau role lain
  if (task.creatorId === currentUserId && task.assigneeId === null && task.targetRole === null) {
    return true;
  }

  // Kondisi 3: Ditujukan untuk divisi/role user ini dan belum di-assign spesifik ke orang lain
  if (task.targetRole === currentUserRole && task.assigneeId === null) {
    return true;
  }

  // Kondisi 4: Ditujukan untuk seluruh tim (publik)
  if (task.assigneeId === null && task.targetRole === null) {
    return true;
  }

  return false;
}

test("Task Delegation: creator mendelegasikan ke assignee lain", () => {
  const creatorId = "user-creator-123";
  const assigneeId = "user-assignee-456";

  const task = {
    id: "task-1",
    title: "Review Gambar Detail",
    creatorId: creatorId,
    assigneeId: assigneeId,
    targetRole: null,
  };

  // Creator view "Tugas Saya"
  const appearsForCreator = evaluateScopeMy(task, creatorId, "PERENCANA");
  assert.equal(appearsForCreator, false, "Tugas yang didelegasikan TIDAK BOLEH muncul di Tugas Saya milik creator");

  // Assignee view "Tugas Saya"
  const appearsForAssignee = evaluateScopeMy(task, assigneeId, "PELAKSANA");
  assert.equal(appearsForAssignee, true, "Tugas yang didelegasikan HARUS muncul di Tugas Saya milik assignee");
});

test("Task Self-Assigned: creator menugaskan tugas ke diri sendiri", () => {
  const userId = "user-123";

  const taskDirect = {
    id: "task-2",
    title: "Buat Laporan Mingguan",
    creatorId: userId,
    assigneeId: userId,
    targetRole: null,
  };

  assert.equal(evaluateScopeMy(taskDirect, userId, "PERENCANA"), true, "Tugas untuk diri sendiri harus muncul");

  const taskUnassigned = {
    id: "task-3",
    title: "Catatan Pribadi",
    creatorId: userId,
    assigneeId: null,
    targetRole: null,
  };

  assert.equal(evaluateScopeMy(taskUnassigned, userId, "PERENCANA"), true, "Catatan tanpa delegasi harus muncul");
});

test("Task Role-Based: tugas untuk divisi/role tertentu", () => {
  const creatorId = "user-owner-999";

  const taskForPelaksana = {
    id: "task-4",
    title: "Inspeksi Bekisting Kolom Lantai 2",
    creatorId: creatorId,
    assigneeId: null,
    targetRole: "PELAKSANA",
  };

  // Untuk creator yang role-nya OWNER (bukan PELAKSANA)
  assert.equal(evaluateScopeMy(taskForPelaksana, creatorId, "OWNER"), false, "Tidak muncul untuk creator non-role");

  // Untuk user divisi PELAKSANA
  assert.equal(evaluateScopeMy(taskForPelaksana, "user-pelaksana-1", "PELAKSANA"), true, "Harus muncul untuk tim Pelaksana");

  // Untuk user divisi FINANCE
  assert.equal(evaluateScopeMy(taskForPelaksana, "user-finance-1", "FINANCE"), false, "Tidak boleh muncul untuk tim Finance");
});

test("Task Public / Team-wide: tugas untuk seluruh tim", () => {
  const creatorId = "user-admin-1";

  const publicTask = {
    id: "task-5",
    title: "Briefing Pagi Jam 08.00",
    creatorId: creatorId,
    assigneeId: null,
    targetRole: null,
  };

  assert.equal(evaluateScopeMy(publicTask, "user-a", "PERENCANA"), true, "Muncul untuk semua anggota tim");
  assert.equal(evaluateScopeMy(publicTask, "user-b", "PELAKSANA"), true, "Muncul untuk semua anggota tim");
  assert.equal(evaluateScopeMy(publicTask, creatorId, "ADMIN"), true, "Muncul untuk creator publik");
});

