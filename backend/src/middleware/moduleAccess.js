'use strict';

const prisma = require('../lib/prisma');
const { getUserAccess } = require('../services/permissionService');

const ACCESS_RANK = { NONE: 0, READ: 1, MANAGE: 2 };

// Izin khusus: boleh melihat harga jual (RAB Selling).
// OWNER selalu boleh. Non-OWNER boleh jika ada override/level
// rab.MANAGE atau ada baris Selling khusus (rab.SELLING).
async function canSeeSellingPrice(user) {
  if (!user) return false;
  // ADMIN mengolah dokumen & harga seperti OWNER (keputusan pemilik sistem).
  if (user.role === 'OWNER' || user.role === 'ADMIN') return true;
  const permissions = await prisma.permission.findMany({
    where: { module: 'rab' },
    select: { id: true, key: true },
  });
  const byKey = new Map(permissions.map((permission) => [permission.key, permission.id]));
  const overridePromise = prisma.userPermissionOverride
    ? prisma.userPermissionOverride.findMany({
        where: { userId: user.id, permissionId: { in: [...byKey.values()] } },
        select: { permission: { select: { key: true } } },
      })
    : Promise.resolve([]);
  const [roleRows, overrideRows] = await Promise.all([
    prisma.rolePermission.findMany({
      where: { role: user.role, permissionId: { in: [...byKey.values()] }, allowed: true },
      select: { permission: { select: { key: true } } },
    }),
    overridePromise,
  ]);
  const keys = new Set([
    ...roleRows.map((row) => row.permission.key),
    ...overrideRows.map((row) => row.permission.key),
  ]);
  if (keys.size === 0) {
    const { DEFAULT_TEMPLATE, permissionKey } = require('../services/permissionService');
    const level = DEFAULT_TEMPLATE[user.role]?.rab || 'NONE';
    if (level !== 'NONE') keys.add(permissionKey('rab', level));
  }
  return keys.has('rab.MANAGE') || keys.has('rab.SELLING');
}

/**
 * Tempelkan flag req.user.canSeeSelling sebelum guard selling RAB.
 */
async function attachSellingAccess(req, res, next) {
  try {
    if (!req.user) return next();
    req.user.canSeeSelling =
      req.user.role === 'OWNER' || req.user.role === 'ADMIN'
        ? true
        : await canSeeSellingPrice({ id: req.user.id, role: req.user.role });
    return next();
  } catch (error) {
    console.error('attachSellingAccess error:', error.message);
    // Fail-closed: tanpa kepastian izin, anggap tidak boleh lihat selling.
    req.user.canSeeSelling = req.user.role === 'OWNER';
    return next();
  }
}

function resolveModule(pathname) {
  const path = String(pathname || '').toLowerCase();
  // Exempt: keamanan & auth punya guard sendiri.
  if (path.startsWith('/api/security') || path.startsWith('/api/auth')) return null;
  if (path.startsWith('/api/hspk') || path.startsWith('/api/work-categories') || path.startsWith('/api/upload') || path.startsWith('/api/jobs')) return 'hspk_editor';
  if (path.includes('/time-schedule') || path.includes('/rap-time-schedule') || path.startsWith('/api/global-schedule')) return 'project';
  if (path.includes('/join-opname')) return 'bv';
  if (path.includes('/complaint') || path.includes('/bast')) return 'project';
  if (path.startsWith('/api/tasks')) return 'task_board';
  if (path.includes('lapangan')) return 'purchasing';
  // Pusat unduh dokumen mengikuti akses RAB (isinya RAB/BV/TS).
  if (path.includes('/document-export')) return 'rab';
  if (path.includes('/rab-items') || path.startsWith('/api/rab')) return 'rab';
  if (path.includes('/bv-items') || path.startsWith('/api/bv')) return 'bv';
  if (path.includes('/survey') || path.startsWith('/api/surveys')) return 'survey';
  if (path.startsWith('/api/finance') || path.startsWith('/api/gl-bank') || path.includes('/material-requests') || path.startsWith('/api/po')) return 'finance';
  if (path.startsWith('/api/purchase') || path.startsWith('/api/retur') || path.includes('/pengajuan-bayar')) return 'purchasing';
  if (path.startsWith('/api/spk')) return 'spk_client';
  if (path.startsWith('/api/clients')) return 'project';
  if (path.startsWith('/api/projects')) return 'project';

  return null;
}

function isWrite(req) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  // Unduh dokumen memakai POST hanya untuk mengirim pilihan, sifatnya baca.
  const path = String(req.originalUrl || req.url || '').toLowerCase();
  if (path.includes('/document-export')) return false;
  return true;
}

function accessFromKeys(module, grantedKeys) {
  if (grantedKeys.has(`${module}.MANAGE`)) return 'MANAGE';
  if (grantedKeys.has(`${module}.READ`)) return 'READ';
  return 'NONE';
}

/**
 * Global enforcement RolePermission.
 * - OWNER & ADMIN selalu lolos.
 * - Template belum di-seed untuk role ini -> fail-open (guard lama per-route tetap jalan).
 * - Template terisi -> READ untuk GET, MANAGE untuk mutasi.
 */
function moduleAccessGuard() {
  return async (req, res, next) => {
    try {
      if (!req.user) return next();
    if (!prisma.projectMember) {
      req.projectScope = null;
      return next();
    }
      // OWNER & ADMIN punya akses penuh: keduanya mengolah data operasional.
      if (req.user.role === 'OWNER' || req.user.role === 'ADMIN') return next();

      const module = resolveModule(req.originalUrl || req.url || '');
      if (!module) return next();

      // Akses efektif: template role + override per user (override menang).
      const access = await getUserAccess(prisma, { id: req.user.id, role: req.user.role });
      const level = access?.[module] || 'NONE';

      const projectId = req.params?.projectId || req.query?.projectId || req.body?.projectId;
      if (req.projectScope && projectId && !req.projectScope.includes(String(projectId))) {
        return res.status(403).json({ error: 'Anda bukan anggota project ini.' });
      }

      if (level === 'NONE') {
        return res.status(403).json({ error: `Akses halaman ${module} ditolak untuk role ${req.user.role}.` });
      }
      if (isWrite(req) && level !== 'MANAGE') {
        return res.status(403).json({ error: `Perubahan data ${module} butuh akses Kelola. Role ${req.user.role} hanya Lihat.` });
      }
      return next();
    } catch (error) {
      console.error('moduleAccessGuard error:', error.message);
      return res.status(503).json({ error: 'Pemeriksaan akses sedang gagal. Coba lagi.' });
    }
  };
}

/**
 * Cek membership project.
 * OWNER/ADMIN global -> lolos. User tanpa ProjectMember -> lolos (belum dibatasi).
 * User dengan ProjectMember -> hanya project anggotanya.
 */
async function canAccessProject(user, projectId) {
  if (!user) return false;
  if (user.role === 'OWNER' || user.role === 'ADMIN') return true;
  if (!prisma.projectMember) return true;
  const membershipCount = await prisma.projectMember.count({ where: { userId: user.id } });
  if (membershipCount === 0) return true;
  if (!projectId) return true;
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId: String(projectId), userId: user.id } },
  });
  return Boolean(member);
}

/**
 * Attach req.projectScope = array id project (null = semua).
 */
async function attachProjectScope(req, res, next) {
  try {
    if (!req.user) return next();
    if (!prisma.projectMember) {
      req.projectScope = null;
      return next();
    }
    if (req.user.role === 'OWNER' || req.user.role === 'ADMIN') {
      req.projectScope = null;
      return next();
    }
    const count = await prisma.projectMember.count({ where: { userId: req.user.id } });
    if (count === 0) {
      req.projectScope = null;
      return next();
    }
    const memberships = await prisma.projectMember.findMany({ where: { userId: req.user.id }, select: { projectId: true } });
    req.projectScope = memberships.map((m) => m.projectId);
    return next();
  } catch (error) {
    console.error('attachProjectScope error:', error.message);
    return res.status(503).json({ error: 'Pemeriksaan membership project sedang gagal. Coba lagi.' });
  }
}

module.exports = {
  ACCESS_RANK,
  moduleAccessGuard,
  resolveModule,
  accessFromKeys,
  canAccessProject,
  attachProjectScope,
  canSeeSellingPrice,
  attachSellingAccess,
};

