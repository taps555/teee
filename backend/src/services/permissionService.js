'use strict';

const ROLE_ORDER = ['OWNER', 'ADMIN', 'FINANCE', 'PURCHASING', 'PERENCANA', 'PELAKSANA'];

const MODULES = [
  { key: 'project', label: 'Project', hint: 'Data dasar proyek. Kelola = boleh membuat, mengubah, dan menghapus proyek' },
  { key: 'project_board', label: 'Project Board', hint: 'Daftar, ringkasan, dan navigasi proyek' },
  { key: 'task_board', label: 'Papan Tugas', hint: 'Task, penugasan, dan progres pekerjaan' },
  { key: 'survey', label: 'Survey', hint: 'Survey lapangan dan hasil 3D' },
  { key: 'design', label: 'Penawaran Desain', hint: 'Penawaran dan persetujuan desain' },
  { key: 'bv', label: 'BV', hint: 'Back Up Volume dan sinkronisasi RAB' },
  { key: 'rab', label: 'RAB Budgeting', hint: 'RAP, OVH, harga jual, export' },
  { key: 'rab_selling', label: 'Harga Jual RAB', hint: 'Harga jual (RAB Selling) dan export yang memuat harga jual. Izin terpisah dari RAB Budgeting.' },
  { key: 'spk_client', label: 'SPK Client', hint: 'Kontrak client' },
  { key: 'spk_subcon', label: 'SPK Subcon', hint: 'Kontrak subcon' },
  { key: 'finance', label: 'Finance', hint: 'Transaksi dan laporan keuangan' },
  { key: 'purchasing', label: 'Purchasing', hint: 'Pengadaan dan permintaan' },
  { key: 'kelola_material', label: 'Kelola Material', hint: 'Permintaan material dari pelaksana ke purchasing' },
  { key: 'hspk_editor', label: 'HSPK / AHSP', hint: 'Master pekerjaan dan komponen HSPK' },
  { key: 'setting', label: 'Setting', hint: 'Profil, user, dan keamanan' },
  { key: 'audit', label: 'Activity Log', hint: 'Jejak aktivitas dan arsip log' },
];

const ACCESS_LEVELS = ['NONE', 'READ', 'MANAGE'];

const SENSITIVE_ACTIONS = {
  bv: ['Bv.EditVolume', 'Bv.LinkRab', 'Bv.Sync', 'Bv.Approve'],
  rab: ['Rab.EditRap', 'Rab.EditOh', 'Rab.SellPrice', 'Rab.Export', 'Rab.Approve'],
  finance: ['Finance.Create', 'Finance.Edit', 'Finance.Approve', 'Finance.Export'],
  purchasing: ['Purchasing.Create', 'Purchasing.Edit', 'Purchasing.Approve'],
  spk_client: ['SpkClient.Create', 'SpkClient.Approve'],
  spk_subcon: ['SpkSubcon.Create', 'SpkSubcon.Approve'],
  setting: ['Setting.ManageUser', 'Setting.ManageRole', 'Setting.Security'],
  audit: ['Audit.View', 'Audit.Archive'],
  hspk_editor: ['Hspk.SaveFromRab'],
};

const DEFAULT_TEMPLATE = {
  OWNER: { project: 'MANAGE', project_board: 'MANAGE', task_board: 'MANAGE', survey: 'MANAGE', design: 'MANAGE', bv: 'MANAGE', rab: 'MANAGE', rab_selling: 'MANAGE', spk_client: 'MANAGE', spk_subcon: 'MANAGE', finance: 'MANAGE', purchasing: 'MANAGE', kelola_material: 'MANAGE', hspk_editor: 'MANAGE', setting: 'MANAGE', audit: 'MANAGE' },
  ADMIN: { project: 'MANAGE', project_board: 'MANAGE', task_board: 'MANAGE', survey: 'MANAGE', design: 'MANAGE', bv: 'MANAGE', rab: 'MANAGE', rab_selling: 'MANAGE', spk_client: 'MANAGE', spk_subcon: 'MANAGE', finance: 'READ', purchasing: 'MANAGE', kelola_material: 'MANAGE', hspk_editor: 'MANAGE', setting: 'READ', audit: 'READ' },
    FINANCE: { project: 'READ', project_board: 'NONE', task_board: 'NONE', survey: 'NONE', design: 'READ', bv: 'READ', rab: 'READ', rab_selling: 'NONE', spk_client: 'READ', spk_subcon: 'READ', finance: 'MANAGE', purchasing: 'READ', kelola_material: 'READ', hspk_editor: 'NONE', setting: 'READ', audit: 'READ' },
    PURCHASING: { project: 'READ', project_board: 'READ', task_board: 'READ', survey: 'NONE', design: 'NONE', bv: 'READ', rab: 'READ', rab_selling: 'NONE', spk_client: 'NONE', spk_subcon: 'READ', finance: 'READ', purchasing: 'MANAGE', kelola_material: 'READ', hspk_editor: 'NONE', setting: 'READ', audit: 'READ' },
    PERENCANA: { project: 'MANAGE', project_board: 'MANAGE', task_board: 'MANAGE', survey: 'MANAGE', design: 'MANAGE', bv: 'MANAGE', rab: 'MANAGE', rab_selling: 'NONE', spk_client: 'READ', spk_subcon: 'READ', finance: 'NONE', purchasing: 'READ', kelola_material: 'READ', hspk_editor: 'MANAGE', setting: 'READ', audit: 'READ' },
    PELAKSANA: { project: 'READ', project_board: 'READ', task_board: 'READ', survey: 'READ', design: 'READ', bv: 'MANAGE', rab: 'READ', rab_selling: 'NONE', spk_client: 'READ', spk_subcon: 'READ', finance: 'NONE', purchasing: 'READ', kelola_material: 'MANAGE', hspk_editor: 'NONE', setting: 'READ', audit: 'NONE' },
};

function permissionKey(moduleKey, level) {
  return `${moduleKey}.${String(level || 'NONE').toUpperCase()}`;
}

function accessFromPermissions(moduleKey, grantedKeys) {
  if (grantedKeys.has(permissionKey(moduleKey, 'MANAGE'))) return 'MANAGE';
  if (grantedKeys.has(permissionKey(moduleKey, 'READ'))) return 'READ';
  return 'NONE';
}

function assertRole(value) {
  const role = String(value || '').toUpperCase();
  if (!ROLE_ORDER.includes(role)) {
    const error = new TypeError('Role tidak dikenal.');
    error.statusCode = 400;
    throw error;
  }
  return role;
}

function normalizeTemplate(input = {}) {
  const result = {};
  for (const role of ROLE_ORDER) {
    const row = input[role] || DEFAULT_TEMPLATE[role] || {};
    result[role] = {};
    for (const module of MODULES) {
      const level = String(row[module.key] || 'NONE').toUpperCase();
      result[role][module.key] = ACCESS_LEVELS.includes(level) ? level : 'NONE';
    }
    // Owner wajib penuh: mencegah lockout pemilik sistem.
    if (role === 'OWNER') result[role] = { ...result[role], ...Object.fromEntries(MODULES.map((m) => [m.key, 'MANAGE'])) };
  }
  return result;
}

async function loadTemplate(prisma) {
  const rows = await prisma.rolePermission.findMany({
    include: { permission: true },
    orderBy: { role: 'asc' },
  });
  if (rows.length === 0) return normalizeTemplate(DEFAULT_TEMPLATE);
  const byRole = {};
  for (const row of rows) {
    if (!row.allowed) continue;
    byRole[row.role] = byRole[row.role] || new Set();
    byRole[row.role].add(row.permission.key);
  }
  const template = {};
  for (const role of ROLE_ORDER) {
    template[role] = {};
    for (const module of MODULES) {
      template[role][module.key] = accessFromPermissions(module.key, byRole[role] || new Set());
    }
  }
  return normalizeTemplate(template);
}

async function saveTemplate(prisma, input) {
  const template = normalizeTemplate(input);
  const permissions = await prisma.permission.findMany();
  const byKey = new Map(permissions.map((row) => [row.key, row]));

  await prisma.$transaction(async (tx) => {
    for (const role of ROLE_ORDER) {
      for (const module of MODULES) {
        const level = template[role][module.key];
        for (const candidate of ACCESS_LEVELS) {
          const key = permissionKey(module.key, candidate);
          const permission = byKey.get(key);
          if (!permission) continue;
          await tx.rolePermission.upsert({
            where: { role_permissionId: { role, permissionId: permission.id } },
            create: { role, permissionId: permission.id, allowed: candidate === level },
            update: { allowed: candidate === level },
          });
        }
      }
    }
  });
  return template;
}

async function seedPermissions(prisma) {
  const rows = [];
  for (const module of MODULES) {
    for (const level of ACCESS_LEVELS) {
      rows.push({ key: permissionKey(module.key, level), module: module.key, action: level });
    }
  }
  // Aksi sensitif (mis. Hspk.SaveFromRab) ikut terdaftar sebagai permission.
  for (const [module, actions] of Object.entries(SENSITIVE_ACTIONS)) {
    for (const action of actions) {
      rows.push({ key: action, module, action });
    }
  }
  await prisma.$transaction(rows.map((row) => prisma.permission.upsert({
    where: { key: row.key }, create: row, update: {},
  })));

  // RolePermission default untuk aksi sensitif baru: sesuai DEFAULT_ACTION_ROLES.
  // Permission role lama tidak tersentuh (aturan Owner tetap).
  for (const [actionKey, roleList] of Object.entries(DEFAULT_ACTION_ROLES)) {
    const permission = await prisma.permission.findUnique({ where: { key: actionKey } });
    if (!permission) continue;
    for (const role of ROLE_ORDER) {
      const allowed = roleList.includes(role) || role === 'OWNER';
      await prisma.rolePermission.upsert({
        where: { role_permissionId: { role, permissionId: permission.id } },
        create: { role, permissionId: permission.id, allowed },
        update: {},
      });
    }
  }

  // Seed hanya membuat permission role yang belum ada.
  // Jangan menimpa RolePermission existing: itu akan membatalkan pengaturan Owner.
  const permissions = await prisma.permission.findMany({ where: { module: { in: MODULES.map((module) => module.key) } } });
  const byKey = new Map(permissions.map((row) => [row.key, row]));
  await prisma.$transaction(ROLE_ORDER.flatMap((role) => MODULES.flatMap((module) => {
    const level = DEFAULT_TEMPLATE[role]?.[module.key] || 'NONE';
    return ACCESS_LEVELS.map((candidate) => {
      const permission = byKey.get(permissionKey(module.key, candidate));
      if (!permission) return null;
      return prisma.rolePermission.upsert({
        where: { role_permissionId: { role, permissionId: permission.id } },
        create: { role, permissionId: permission.id, allowed: candidate === level },
        update: {},
      });
    }).filter(Boolean);
  }).flat()));
}

/**
 * Akses efektif user: template role + override per user.
 * Urutan: override per user menang atas template role.
 * OWNER selalu full MANAGE (tidak bisa di-override).
 */
async function getUserAccess(prisma, user) {
  if (!user) return null;
  if (user.role === 'OWNER') {
    return Object.fromEntries(MODULES.map((module) => [module.key, 'MANAGE']));
  }
  let overridden = new Set();
  if (prisma.userPermissionOverride) {
    const overrideRows = await prisma.userPermissionOverride.findMany({
      where: { userId: user.id },
      include: { permission: true },
    });
    overridden = new Set(overrideRows.map((row) => row.permission.key));
  }

  const roleRows = await prisma.rolePermission.findMany({
    where: { role: user.role, allowed: true },
    include: { permission: true },
  });
  const roleKeys = new Set(roleRows.map((row) => row.permission.key));
  if (roleKeys.size === 0) {
    const defaults = DEFAULT_TEMPLATE[user.role] || {};
    for (const [moduleKey, level] of Object.entries(defaults)) {
      if (level !== 'NONE') roleKeys.add(permissionKey(moduleKey, level));
    }
  }

  const access = {};
  const defaults = DEFAULT_TEMPLATE[user.role] || {};
  for (const module of MODULES) {
    let level = 'NONE';
    if (roleKeys.has(permissionKey(module.key, 'MANAGE'))) level = 'MANAGE';
    else if (roleKeys.has(permissionKey(module.key, 'READ'))) level = 'READ';
    else if (!roleKeys.has(permissionKey(module.key, 'NONE')) && defaults[module.key]) level = defaults[module.key];
    // Override per user menimpa hasil template role.
    if (overridden.has(permissionKey(module.key, 'MANAGE'))) level = 'MANAGE';
    else if (overridden.has(permissionKey(module.key, 'READ'))) level = 'READ';
    else if (overridden.has(permissionKey(module.key, 'NONE'))) level = 'NONE';
    access[module.key] = level;
  }
  return access;
}

/**
 * Cek izin aksi sensitif (mis. Hspk.SaveFromRab).
 * OWNER selalu boleh. Role lain: RolePermission table (key = aksi),
 * fallback ke DEFAULT_ACTION_ROLES bila belum di-seed.
 */
const DEFAULT_ACTION_ROLES = {
  'Hspk.SaveFromRab': ['OWNER', 'ADMIN', 'PERENCANA'],
};

async function canUseAction(db, user, actionKey) {
  if (!user) return false;
  if (user.role === 'OWNER') return true;
  try {
    const permission = await db.permission.findUnique({ where: { key: actionKey } });
    if (permission) {
      const roleRow = await db.rolePermission.findFirst({
        where: { role: user.role, permissionId: permission.id, allowed: true },
      });
      if (roleRow) return true;
      const overrideRow = await db.userPermissionOverride.findFirst({
        where: { userId: user.id, permissionId: permission.id, allowed: true },
      });
      if (overrideRow) return true;
      return false;
    }
  } catch { /* DB belum punya permission ter-seed: fallback */ }
  return (DEFAULT_ACTION_ROLES[actionKey] || []).includes(user.role);
}

function canManageRole(actorRole, targetRole) {  if (actorRole === 'OWNER') return true;
  if (actorRole !== 'ADMIN') return false;
  return !['OWNER', 'ADMIN'].includes(targetRole);
}

module.exports = {
  ROLE_ORDER,
  MODULES,
  ACCESS_LEVELS,
  SENSITIVE_ACTIONS,
  DEFAULT_TEMPLATE,
  permissionKey,
  normalizeTemplate,
  loadTemplate,
  saveTemplate,
  seedPermissions,
  canManageRole,
  assertRole,
  getUserAccess,
  canUseAction,
  DEFAULT_ACTION_ROLES,
};
