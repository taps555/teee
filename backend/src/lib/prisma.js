'use strict';

// Force reload Prisma Client supaya versi baru (dengan workCategoryId) ter-load
delete require.cache[require.resolve('@prisma/client')];

const { PrismaClient } = require('@prisma/client');
const { isActive: isDiffContextActive, pushDiff } = require('../services/activityDiff');

// Model yang tidak perlu dicatat diff-nya (log audit itu sendiri & tabel teknis).
const DIFF_SKIP_MODELS = new Set(['ActivityLog', 'ActivityArchive', 'Session', 'VerificationCode']);

function delegateFor(model) {
  if (!model) return null;
  const key = model.charAt(0).toLowerCase() + model.slice(1);
  return basePrisma[key] || null;
}

// Diff before/after untuk update & delete satu baris. Hanya aktif bila request
// sedang berada di dalam konteks activityLogger, jadi biaya tambahan (1 SELECT)
// tidak terjadi pada request yang tidak dicatat.
async function captureBefore(model, operation, args) {
  if (!isDiffContextActive()) return null;
  if (DIFF_SKIP_MODELS.has(model)) return null;
  if (!['update', 'delete'].includes(operation)) return null;
  const id = args?.where?.id;
  if (!id || typeof id !== 'string') return null;
  const delegate = delegateFor(model);
  if (!delegate?.findUnique) return null;
  try {
    return await delegate.findUnique({ where: { id } });
  } catch {
    return null;
  }
}

// Singleton supaya tidak buka banyak koneksi
const globalForPrisma = globalThis;

const basePrisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  ...(process.env.DATABASE_URL && {
    datasources: {
      db: {
        url: process.env.DATABASE_URL,
      },
    },
  }),
});

const APPROVAL_LOCK_MARKER = 'BV_RAB_APPROVAL_LOCKED';

function mapApprovalLockError(error) {
  if (!String(error?.message || '').includes(APPROVAL_LOCK_MARKER)) return error;
  const locked = new Error(
    'BV/RAB sedang dikunci oleh proses approval. Tunggu keputusan reviewer atau buat revisi baru sebelum mengubah data.',
  );
  locked.statusCode = 409;
  locked.code = APPROVAL_LOCK_MARKER;
  return locked;
}

// Trigger PostgreSQL menjadi otoritas terakhir untuk write BV/RAB. Extension
// ini hanya menerjemahkan marker trigger tersebut ke kontrak HTTP 409 yang
// sudah digunakan seluruh route BV/RAB; error Prisma lain tetap diteruskan.
const prisma = basePrisma.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const before = await captureBefore(model, operation, args);
        let result;
        try {
          result = await query(args);
        } catch (error) {
          throw mapApprovalLockError(error);
        }
        if (before) {
          pushDiff({
            model,
            operation,
            id: args?.where?.id || null,
            before,
            after: operation === 'delete' ? null : result,
          });
        }
        return result;
      },
    },
    $queryRaw({ args, query }) {
      return query(args).catch((error) => {
        throw mapApprovalLockError(error);
      });
    },
    $queryRawUnsafe({ args, query }) {
      return query(args).catch((error) => {
        throw mapApprovalLockError(error);
      });
    },
    $executeRaw({ args, query }) {
      return query(args).catch((error) => {
        throw mapApprovalLockError(error);
      });
    },
    $executeRawUnsafe({ args, query }) {
      return query(args).catch((error) => {
        throw mapApprovalLockError(error);
      });
    },
  },
});

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

module.exports = prisma;
