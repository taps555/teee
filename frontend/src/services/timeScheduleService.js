import { openAuthenticatedDocument } from './authenticatedDocumentService';
import { buildApiUrl, sanitizeFilePart, formatFilenameDate, getLocalTodayInputDate } from './utils';

const rawApi = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');
const API_BASE_URL = rawApi ? `${rawApi}/api` : '/api';

function buildTimeScheduleExportFilename({ projectName, projectId, filterLabel, subCategoryCode, ext = 'xlsx' }) {
  const projectPart = sanitizeFilePart(projectName) || sanitizeFilePart(projectId) || 'Project';
  const filterPart = filterLabel && filterLabel !== 'General' ? sanitizeFilePart(filterLabel).toUpperCase() : 'General';
  const subPart = subCategoryCode ? sanitizeFilePart(subCategoryCode).toUpperCase() : '';
  const datePart = formatFilenameDate(getLocalTodayInputDate());
  const parts = ['Time_Schedule', projectPart, filterPart, subPart, datePart].filter(Boolean);
  return `${parts.join('_')}.${ext}`;
}

const authHeaders = () => {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};


async function handleResponse(res) {
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error || json?.message || `Error status ${res.status}`);
  return json;
}

export const timeScheduleService = {
  getProjects: async () => {
    const res = await fetch(`${API_BASE_URL}/projects?includeProgress=false`, { headers: authHeaders() });
    return handleResponse(res);
  },

  getGlobalSchedule: async () => {
    const res = await fetch(`${API_BASE_URL}/global-schedule`, { headers: authHeaders() });
    return handleResponse(res);
  },

  getSchedule: async (projectId, filterValue, workSubCategoryId) => {
    const origin = typeof window !== 'undefined' && window.location ? window.location.origin : 'http://localhost';
    const url = new URL(`${API_BASE_URL}/projects/${projectId}/rap-time-schedule`, origin);
    if (filterValue && filterValue !== 'General') {
      if (filterValue.length > 20) {
        url.searchParams.append('workCategoryId', filterValue);
      } else {
        url.searchParams.append('discipline', filterValue);
      }
    }
    if (workSubCategoryId) {
      url.searchParams.append('workSubCategoryId', workSubCategoryId);
    }
    const res = await fetch(url.toString(), { headers: authHeaders() });
    return handleResponse(res);
  },

  updateStartDate: async (projectId, startDate) => {
    const res = await fetch(`${API_BASE_URL}/projects/${projectId}/start-date`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ startDate }),
    });
    return handleResponse(res);
  },

  updateItemSchedule: async (rabItemId, startDate, endDate) => {
    const res = await fetch(`${API_BASE_URL}/rap-items/${rabItemId}/schedule`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ startDate, endDate }),
    });
    return handleResponse(res);
  },

  updateBatchSchedule: async (projectId, schedules) => {
    const res = await fetch(`${API_BASE_URL}/projects/${projectId}/rap-time-schedule/batch`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ schedules }),
    });
    return handleResponse(res);
  },

  deleteItemSchedule: async (rabItemId) => {
    const res = await fetch(`${API_BASE_URL}/rap-items/${rabItemId}/schedule`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    return handleResponse(res);
  },

  addItemScheduleColor: async (rabItemId, colorData) => {
    const res = await fetch(`${API_BASE_URL}/rap-items/${rabItemId}/schedule/colors`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(colorData),
    });
    return handleResponse(res);
  },

  updateItemScheduleColor: async (rabItemId, colorId, colorData) => {
    const res = await fetch(`${API_BASE_URL}/rap-items/${rabItemId}/schedule/colors/${colorId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(colorData),
    });
    return handleResponse(res);
  },

  deleteItemScheduleColor: async (rabItemId, colorId) => {
    const res = await fetch(`${API_BASE_URL}/rap-items/${rabItemId}/schedule/colors/${colorId}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    return handleResponse(res);
  },

  exportExcel(projectId, filterValue, meta = {}) {
    const params = {};
    if (filterValue && filterValue !== 'General') {
      if (filterValue.length > 20) {
        params.workCategoryId = filterValue;
      } else {
        params.discipline = filterValue;
      }
    }
    const url = buildApiUrl(API_BASE_URL, `/projects/${projectId}/time-schedule/export`, params);
    const filename = buildTimeScheduleExportFilename({
      projectName: meta.projectName,
      projectId,
      filterLabel: meta.filterLabel || (filterValue && filterValue.length <= 20 ? filterValue : ''),
      subCategoryCode: meta.subCategoryCode,
      ext: 'xlsx',
    });
    return openAuthenticatedDocument(url, { download: true, filename });
  }
};