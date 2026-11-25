import { openAuthenticatedDocument } from './authenticatedDocumentService';

const rawApi = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');
const API_BASE_URL = rawApi ? `${rawApi}/api` : '/api';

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

  exportExcel(projectId, filterValue) {
    const url = new URL(`${API_BASE_URL}/projects/${projectId}/time-schedule/export`);
    if (filterValue && filterValue !== 'General') {
      if (filterValue.length > 20) {
        url.searchParams.append('workCategoryId', filterValue);
      } else {
        url.searchParams.append('discipline', filterValue);
      }
    }
    return openAuthenticatedDocument(url.toString(), { download: true, filename: `time-schedule-${projectId}.xlsx` });
  }
};