'use strict';

// Pencatat aktivitas: mengubah request HTTP menjadi aksi bisnis yang bisa
// dibaca manusia — siapa, modul apa, entitas apa, project apa, berubah apa.

const SENSITIVE_KEYS = /password|passwd|secret|token|authorization|otp|code/i;
const DIFF_IGNORED_FIELDS = new Set(['createdAt', 'updatedAt', 'updatedBy', 'deletedAt']);
const MAX_DIFF_FIELDS = 40;
const MAX_STRING = 300;

function sanitizeActivityData(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 5) return '[TRUNCATED]';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitizeActivityData(item, depth + 1));
  if (typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [
    key,
    SENSITIVE_KEYS.test(key) ? '[REDACTED]' : sanitizeActivityData(child, depth + 1),
  ]));
}

function shouldTrackRequest(method, requestPath) {
  const upper = String(method || '').toUpperCase();
  const pathname = String(requestPath || '').split('?')[0];
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(upper)) return true;
  if (upper !== 'GET') return false;
  return /(\/export(?:-|\/|$)|\/download(?:\/|$)|\/pdf\/(?:view|download)(?:\/|$)|\/view(?:\/|$))/i.test(pathname);
}

function idFromPath(requestPath, marker) {
  const pieces = String(requestPath || '').split('/').filter(Boolean);
  const index = pieces.indexOf(marker);
  return index >= 0 ? pieces[index + 1] || null : null;
}

function projectIdFromPath(requestPath) {
  const pieces = String(requestPath || '').split('/').filter(Boolean);
  const index = pieces.indexOf('projects');
  return index >= 0 ? pieces[index + 1] || null : null;
}

function responseRecord(responseBody = {}) {
  return responseBody?.data?.data || responseBody?.data || responseBody || {};
}

// --- Modul -----------------------------------------------------------------
// Urutan penting: pola paling spesifik lebih dulu.
const MODULE_RULES = [
  [/(\/api\/auth\b|\/api\/security\b)/, 'AUTH'],
  [/survey-3d/, 'SURVEY_3D'],
  [/surveys/, 'SURVEY'],
  [/design-quotation/, 'DESIGN_QUOTATION'],
  [/bv-rab-approval/, 'APPROVAL'],
  [/(\/api\/jobs\b|\/api\/price-items\b|hspk|upload)/, 'HSPK'],
  [/bv-item/, 'BV'],
  [/(rab-item|rab-group|rab-budget)/, 'RAB'],
  [/spk-contract/, 'SPK'],
  [/(purchase-order|\/api\/po\b|delivery-receipt|retur-pembelian)/, 'PURCHASING'],
  [/(pembayaran|invoice|buku-besar|finance)/, 'FINANCE'],
  [/(permissions|permission|setting)/, 'SETTING'],
  [/(tasks|task-item)/, 'TASK'],
  [/clients/, 'CLIENT'],
  [/basts?\b/, 'BAST'],
  [/(material-request|permintaan-habis-pakai)/, 'MATERIAL'],
  [/(approve|verify|reject)/, 'APPROVAL'],
  [/projects/, 'PROJECT'],
];

function inferModule(requestPath, body = {}) {
  const pathname = String(requestPath || '').toLowerCase();
  if (pathname.includes('spk-contract')) {
    return String(body?.type || '').toUpperCase() === 'SUBCON' ? 'SPK_SUBCON' : 'SPK';
  }
  for (const [pattern, module] of MODULE_RULES) {
    if (pattern.test(pathname)) return module;
  }
  return 'SYSTEM';
}

// --- Aksi ------------------------------------------------------------------
function genericAction(method, requestPath) {
  const pathname = String(requestPath || '').toLowerCase();
  if (pathname.endsWith('/auth/login') || pathname.includes('/login')) return 'LOGIN';
  if (pathname.includes('/logout')) return 'LOGOUT';
  if (pathname.includes('/register')) return 'REGISTER';
  if (pathname.includes('/approve')) return 'APPROVE';
  if (pathname.includes('/verify')) return 'VERIFY';
  if (pathname.includes('/reject')) return 'REJECT';
  if (pathname.includes('/issue')) return 'ISSUE';
  if (pathname.includes('/sign')) return 'SIGN';
  if (pathname.includes('/cancel')) return 'CANCEL';
  if (pathname.includes('/export') || pathname.includes('/download')) return 'EXPORT';
  if (pathname.includes('/pdf/view') || pathname.endsWith('/view')) return 'VIEW_DOCUMENT';
  if (pathname.includes('/reorder')) return 'REORDER';
  if (pathname.includes('/sync')) return 'SYNC';
  if (pathname.includes('/link')) return 'LINK';
  if (pathname.includes('/duplicate')) return 'DUPLICATE';
  const upper = String(method || '').toUpperCase();
  return ({ POST: 'CREATE', PUT: 'UPDATE', PATCH: 'UPDATE', DELETE: 'DELETE' })[upper] || 'VIEW';
}

// --- Entitas ---------------------------------------------------------------
function inferEntityType(requestPath) {
  const lower = String(requestPath || '').toLowerCase();
  if (lower.includes('bv-rab-approval')) return 'APPROVAL';
  if (lower.includes('bv-item')) return 'BV_ITEM';
  if (lower.includes('bv-breakdown')) return 'BV_BREAKDOWN';
  if (lower.includes('rab-item')) return 'RAB_ITEM';
  if (lower.includes('rab-group')) return 'RAB_GROUP';
  if (lower.includes('spk-contract')) return 'SPK_CONTRACT';
  if (lower.includes('purchase-order') || /\/api\/po(\/|$)/.test(lower)) return 'PURCHASE_ORDER';
  if (lower.includes('delivery-receipt')) return 'DELIVERY_RECEIPT';
  if (lower.includes('retur-pembelian')) return 'RETUR_PEMBELIAN';
  if (lower.includes('price-items')) return 'PRICE_ITEM';
  if (lower.includes('/jobs')) return 'JOB_TYPE';
  if (lower.includes('permissions')) return 'PERMISSION';
  if (lower.includes('task')) return 'TASK';
  if (lower.includes('client')) return 'CLIENT';
  if (lower.includes('basts') || lower.includes('bast')) return 'BAST';
  if (lower.includes('survey-3d')) return 'SURVEY_3D';
  if (lower.includes('survey')) return 'SURVEY';
  if (lower.includes('design-quotation')) return 'DESIGN_QUOTATION';
  if (lower.includes('material-request') || lower.includes('permintaan-habis-pakai')) return 'MATERIAL_REQUEST';
  if (lower.includes('user')) return 'USER';
  if (lower.includes('project')) return 'PROJECT';
  return 'RECORD';
}

const ENTITY_LOOKUP = {
  PROJECT: { model: 'project', nameFields: ['name'] },
  BV_ITEM: { model: 'bvItem', nameFields: ['name'] },
  RAB_ITEM: { model: 'rabItem', nameFields: ['name'] },
  RAB_GROUP: { model: 'rabGroup', nameFields: ['name'] },
  SPK_CONTRACT: { model: 'spkContract', nameFields: ['spkNumber'] },
  PURCHASE_ORDER: { model: 'purchaseOrder', nameFields: ['poNumber'] },
  DELIVERY_RECEIPT: { model: 'deliveryReceipt', nameFields: ['receiptNumber', 'nomorTerima'] },
  RETUR_PEMBELIAN: { model: 'returPembelian', nameFields: ['returNumber', 'nomorRetur'] },
  PRICE_ITEM: { model: 'priceItem', nameFields: ['name'] },
  JOB_TYPE: { model: 'jobType', nameFields: ['name'] },
  TASK: { model: 'taskItem', nameFields: ['title'] },
  CLIENT: { model: 'client', nameFields: ['name'] },
  SURVEY: { model: 'surveyReport', nameFields: ['title'] },
  DESIGN_QUOTATION: { model: 'designQuotation', nameFields: ['number', 'nomor'] },
  USER: { model: 'user', nameFields: ['name', 'username'] },
  PERMISSION: { model: 'permission', nameFields: ['label', 'key', 'code'] },
};

// --- Diff ------------------------------------------------------------------
function truncateValue(value) {
  if (typeof value === 'string' && value.length > MAX_STRING) return `${value.slice(0, MAX_STRING)}…`;
  return value;
}

function sameValue(a, b) {
  if (a === b) return true;
  if (a instanceof Date || b instanceof Date) {
    return new Date(a).getTime() === new Date(b).getTime();
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

// Ubah hasil tangkapan Prisma (before/after) menjadi diff per field.
function buildFieldDiff(before, after) {
  if (!before || typeof before !== 'object') return null;
  const fields = {};
  let count = 0;
  for (const [key, beforeValue] of Object.entries(before)) {
    if (count >= MAX_DIFF_FIELDS) break;
    if (DIFF_IGNORED_FIELDS.has(key)) continue;
    if (SENSITIVE_KEYS.test(key)) {
      fields[key] = { before: '[REDACTED]', after: '[REDACTED]' };
      count += 1;
      continue;
    }
    const afterValue = after && typeof after === 'object' ? after[key] : undefined;
    if (sameValue(beforeValue, afterValue)) continue;
    fields[key] = {
      before: truncateValue(sanitizeActivityData(beforeValue)),
      after: truncateValue(sanitizeActivityData(afterValue ?? null)),
    };
    count += 1;
  }
  return count ? fields : null;
}

function changesFromDiffs(diffs = []) {
  const entries = [];
  for (const diff of diffs) {
    const fields = buildFieldDiff(diff.before, diff.after);
    if (!fields) continue;
    entries.push({
      model: diff.model,
      operation: diff.operation,
      recordId: diff.id || null,
      fields,
    });
  }
  if (!entries.length) return null;
  return { diff: entries };
}

// --- Klasifikasi utama ------------------------------------------------------
function classifyActivity({ method, path: requestPath, body = {}, statusCode = 200, responseBody = {}, diffs = [] } = {}) {
  const record = responseRecord(responseBody);
  const pathname = String(requestPath || '').split('?')[0];
  const module = inferModule(pathname, body);
  const action = genericAction(method, pathname);
  const succeeded = Number(statusCode) < 400;
  const diffChanges = changesFromDiffs(diffs);

  if (action === 'LOGIN' || action === 'REGISTER' || action === 'LOGOUT') {
    const attempted = String(body.username || body.email || body.name || '').trim() || null;
    const verb = action === 'LOGIN' ? 'Masuk' : action === 'LOGOUT' ? 'Keluar' : 'Mendaftar';
    return {
      module: 'AUTH',
      action,
      entityType: 'USER',
      entityId: record?.id || null,
      entityName: attempted || record?.username || record?.name || null,
      projectId: null,
      projectName: null,
      summary: `${verb}${attempted ? ` sebagai “${attempted}”` : ''}${succeeded ? '' : ' gagal'}`,
      changes: {},
    };
  }

  if (/^\/api\/finance\/po\/[^/]+\/approve$/i.test(pathname)) {
    const entityId = idFromPath(pathname, 'po') || record.id || null;
    const entityName = record.poNumber || record.nomorPO || entityId || 'PO';
    return {
      module: 'APPROVAL', action: 'APPROVE', entityType: 'PURCHASE_ORDER', entityId, entityName,
      projectId: record.project?.id || record.projectId || null,
      projectName: record.project?.name || null,
      summary: succeeded ? `Menyetujui PO Jasa ${entityName}` : `Percobaan menyetujui PO Jasa ${entityName} gagal`,
      changes: { status: { before: 'MENUNGGU_ATASAN', after: succeeded ? 'APPROVED' : 'GAGAL' } },
    };
  }

  if (/^\/api\/security\/me$/i.test(pathname) && ['PUT', 'PATCH'].includes(String(method).toUpperCase())) {
    return {
      module: 'PROFILE', action: 'UPDATE_PROFILE', entityType: 'USER', entityId: record.id || null,
      entityName: record.name || null, projectId: null, projectName: null,
      summary: succeeded ? 'Mengubah profil sendiri' : 'Percobaan mengubah profil sendiri gagal',
      changes: sanitizeActivityData(body),
    };
  }

  const guessedName = record.name || record.title || record.spkNumber || record.poNumber || null;
  const entityType = inferEntityType(pathname);
  const entityId = record.id
    || idFromPath(pathname, entityType === 'PROJECT' ? 'projects' : 'id')
    || (entityType === 'PROJECT' ? projectIdFromPath(pathname) : null)
    || null;
  const verb = ({
    CREATE: 'Menambah', UPDATE: 'Mengubah', DELETE: 'Menghapus', EXPORT: 'Mengunduh',
    VIEW_DOCUMENT: 'Melihat', APPROVE: 'Menyetujui', VERIFY: 'Memverifikasi', REJECT: 'Menolak',
    ISSUE: 'Menerbitkan', SIGN: 'Menandatangani', CANCEL: 'Membatalkan', REORDER: 'Mengubah urutan',
    SYNC: 'Menyinkronkan', LINK: 'Menghubungkan', DUPLICATE: 'Menduplikasi',
  })[action] || 'Mengakses';
  const entityLabel = entityType.replaceAll('_', ' ').toLowerCase();
  return {
    module,
    action,
    entityType,
    entityId,
    entityName: guessedName,
    projectId: record.projectId || record.project?.id || body.projectId || projectIdFromPath(pathname) || null,
    projectName: record.project?.name || null,
    summary: `${verb} ${entityLabel}${guessedName ? ` “${guessedName}”` : ''}${succeeded ? '' : ' gagal'}`,
    changes: diffChanges || sanitizeActivityData(body),
  };
}

// --- Resolusi aktor / project / entitas (dengan cache singkat) --------------
const CACHE_TTL_MS = 60 * 1000;
const cache = new Map();

function cached(key, loader) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) return hit.value;
  const value = loader().catch(() => null);
  cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
  if (cache.size > 2000) cache.clear();
  return value;
}

async function resolveActor(prisma, req) {
  const user = req?.user || {};
  const userId = user.userId || user.id || null;
  let name = user.name || user.username || null;
  let username = user.username || null;
  let role = user.role || null;
  if (userId && (!name || !username)) {
    const record = await cached(`user:${userId}`, () => prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, username: true, role: true },
    }));
    if (record) {
      name = name || record.name || record.username || null;
      username = username || record.username || null;
      role = role || record.role || null;
    }
  }
  return { userId, userName: name, username, role };
}

async function resolveProjectName(prisma, projectId) {
  if (!projectId) return null;
  const record = await cached(`project:${projectId}`, () => prisma.project.findUnique({
    where: { id: projectId },
    select: { name: true },
  }));
  return record?.name || null;
}

async function resolveEntityName(prisma, entityType, entityId) {
  if (!entityId) return null;
  const lookup = ENTITY_LOOKUP[entityType];
  if (!lookup) return null;
  const delegate = prisma[lookup.model];
  if (!delegate?.findUnique) return null;
  const select = Object.fromEntries(lookup.nameFields.map((field) => [field, true]));
  const record = await cached(`entity:${entityType}:${entityId}`, () => delegate.findUnique({
    where: { id: entityId },
    select,
  }).catch(() => null));
  if (!record) return null;
  for (const field of lookup.nameFields) {
    if (record[field]) return String(record[field]);
  }
  return null;
}

function normalizeIp(req) {
  const forwarded = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req?.ip || req?.socket?.remoteAddress || null;
}

async function writeActivityLog(prisma, req, result = {}) {
  if (!prisma?.activityLog?.create) return null;
  const classified = classifyActivity({
    method: req?.method,
    path: req?.originalUrl || req?.url,
    body: req?.body,
    statusCode: result.statusCode,
    responseBody: result.responseBody,
    diffs: result.diffs || [],
  });

  const actor = await resolveActor(prisma, req);
  const projectName = classified.projectName
    || await resolveProjectName(prisma, classified.projectId);
  const entityName = classified.entityName
    || await resolveEntityName(prisma, classified.entityType, classified.entityId);

  return prisma.activityLog.create({
    data: {
      userId: actor.userId,
      userName: actor.userName,
      role: actor.role,
      module: classified.module,
      action: classified.action,
      status: Number(result.statusCode) < 400 ? 'SUCCESS' : 'FAILED',
      entityType: classified.entityType,
      entityId: classified.entityId,
      entityName,
      projectId: classified.projectId,
      projectName,
      summary: classified.summary,
      changes: classified.changes || {},
      requestMethod: req?.method || null,
      requestPath: String(req?.originalUrl || req?.url || '').split('?')[0],
      statusCode: Number(result.statusCode) || 0,
      ipAddress: normalizeIp(req),
      userAgent: req?.headers?.['user-agent'] || null,
    },
  });
}

module.exports = {
  sanitizeActivityData,
  shouldTrackRequest,
  classifyActivity,
  writeActivityLog,
  normalizeIp,
  resolveActor,
  resolveProjectName,
  resolveEntityName,
  buildFieldDiff,
  changesFromDiffs,
  inferModule,
  inferEntityType,
};
