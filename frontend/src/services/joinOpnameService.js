import { buildApiUrl, parseJsonSafe } from "./utils";
import { openAuthenticatedDocument } from './authenticatedDocumentService';

const rawApi = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');
const API_BASE_URL = rawApi ? `${rawApi}/api` : '/api';

async function handleResponse(response) {
  const json = await parseJsonSafe(response);
  if (!response.ok) throw new Error(json?.error || json?.message || `Error status ${response.status}`);
  return json;
}
const EXPORT_TYPE_LABEL = {
  daily: "Harian",
  weekly: "Mingguan",
  monthly: "Bulanan",
  overall: "Keseluruhan",
};

function sanitizeFilePart(value) {
  return String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function formatFilenameDate(dateStr) {
  if (!dateStr) return "";
  const clean = String(dateStr).slice(0, 10);
  const [y, m, d] = clean.split("-");
  if (y && m && d) return `${d}-${m}-${y}`;
  return sanitizeFilePart(clean);
}

function buildJoinOpnameExportFilename({ projectName, projectId, filterLabel, subCategoryCode, date, type, ext }) {
  const projectPart = sanitizeFilePart(projectName) || sanitizeFilePart(projectId) || "Project";
  const filterPart = filterLabel && filterLabel !== "General" ? sanitizeFilePart(filterLabel).toUpperCase() : "General";
  const subPart = subCategoryCode ? sanitizeFilePart(subCategoryCode).toUpperCase() : "";
  const typePart = EXPORT_TYPE_LABEL[type] || "Harian";
  const datePart = formatFilenameDate(date);
  const parts = ["Join_Opname", projectPart, filterPart, subPart, typePart, datePart].filter(Boolean);
  return `${parts.join("_")}.${ext}`;
}

export const joinOpnameService = {
  getAuthHeaders: () => {
    const token = localStorage.getItem('token');
    return token ? { 'Authorization': `Bearer ${token}` } : {};
  },
  getProjects: async () => {
    const response = await fetch(buildApiUrl(API_BASE_URL, "/projects", { includeProgress: "false" }), {
      headers: joinOpnameService.getAuthHeaders()
    });
    return handleResponse(response);
  },

  getJoinOpname: async (projectId, filterValue, workSubCategoryId) => {
    const params = {};
    if (filterValue && filterValue !== "General") {
      if (filterValue.length > 20) {
        params.workCategoryId = filterValue;
      } else {
        params.discipline = filterValue;
      }
    }
    if (workSubCategoryId) {
      params.workSubCategoryId = workSubCategoryId;
    }
    const response = await fetch(buildApiUrl(API_BASE_URL, `/projects/${projectId}/join-opname`, params), {
      headers: joinOpnameService.getAuthHeaders()
    });
    return handleResponse(response);
  },

  updateProgress: async (rabItemId, date, progressPercent, files = null) => {
    const formData = new FormData();
    formData.append("date", date);
    formData.append("progressPercent", progressPercent);

    if (files && files.length > 0) {
      const { compressFiles } = await import('../utils/imageCompression.js');
      const compressedFiles = await compressFiles(files);
      for (let i = 0; i < compressedFiles.length; i++) {
        formData.append("foto", compressedFiles[i]);
      }
    }

    const response = await fetch(buildApiUrl(API_BASE_URL, `/rab-items/${rabItemId}/progress`), {
      method: "PUT",
      body: formData, // fetch otomatis mengatur headers Content-Type multipart/form-data
      headers: joinOpnameService.getAuthHeaders()
    });
    return handleResponse(response);
  },

  deleteProgressPhoto: async (rabItemId, date, photoUrl) => {
    const response = await fetch(buildApiUrl(API_BASE_URL, `/rab-items/${rabItemId}/progress/photo`), {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        ...joinOpnameService.getAuthHeaders(),
      },
      body: JSON.stringify({ date, photoUrl }),
    });
    return handleResponse(response);
  },

  exportPdf: (projectId, filterValue, date, type, workSubCategoryId, meta = {}) => {
    const params = {};
    if (filterValue && filterValue !== "General") {
      if (filterValue.length > 20) {
        params.workCategoryId = filterValue;
      } else {
        params.discipline = filterValue;
      }
    }
    if (workSubCategoryId) {
      params.workSubCategoryId = workSubCategoryId;
    }
    if (date) params.date = date;
    if (type) params.type = type;

    const url = buildApiUrl(API_BASE_URL, `/projects/${projectId}/join-opname/export/pdf`, params);
    const filename = buildJoinOpnameExportFilename({
      projectName: meta.projectName,
      projectId,
      filterLabel: meta.filterLabel || (filterValue && filterValue.length <= 20 ? filterValue : ""),
      subCategoryCode: meta.subCategoryCode,
      date,
      type,
      ext: "pdf",
    });
    return openAuthenticatedDocument(url, { download: true, filename });
  },

  exportExcel: (projectId, filterValue, date, type = "daily", workSubCategoryId = null, monthStr = null, meta = {}) => {
    const params = {};
    if (filterValue && filterValue !== "General") {
      if (filterValue.length > 20) {
        params.workCategoryId = filterValue;
      } else {
        params.discipline = filterValue;
      }
    }
    if (workSubCategoryId) {
      params.workSubCategoryId = workSubCategoryId;
    }
    if (date) params.date = date;
    if (type) params.type = type;
    if (monthStr) params.month = monthStr;

    const url = buildApiUrl(API_BASE_URL, `/projects/${projectId}/join-opname/export/excel`, params);
    const filename = buildJoinOpnameExportFilename({
      projectName: meta.projectName,
      projectId,
      filterLabel: meta.filterLabel || (filterValue && filterValue.length <= 20 ? filterValue : ""),
      subCategoryCode: meta.subCategoryCode,
      date,
      type,
      ext: "xlsx",
    });
    return openAuthenticatedDocument(url, { download: true, filename });
  }
};