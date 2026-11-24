// src/services/groupService.js
import { fetchAPI } from './api';

const authHeaders = () => {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export const groupService = {
  // Ambil tree group untuk project tertentu
  getByProjectId: (projectId, discipline = '', workCategoryId = null, module = '') => {
    const params = new URLSearchParams();
    if (workCategoryId) params.set('workCategoryId', workCategoryId);
    else if (discipline) params.set('discipline', discipline);
    if (module) params.set('module', module);
    const query = params.toString();
    return fetchAPI(`/projects/${projectId}/rab-groups${query ? `?${query}` : ''}`, { headers: authHeaders() });
  },

  // Buat Group / Sub-Group baru
  create: (projectId, data) =>
    fetchAPI(`/projects/${projectId}/rab-groups`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(data),
    }),

  // Edit Group / Sub-Group
  update: (id, data) =>
    fetchAPI(`/rab-groups/${id}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify(data),
    }),

  // Preview hapus Group
  deletePreview: (id, module = '') => {
    const query = module ? `?module=${encodeURIComponent(module)}` : '';
    return fetchAPI(`/rab-groups/${id}/delete-preview${query}`, { headers: authHeaders() });
  },

  // Hapus Group
  delete: (id, module = '') => {
    const query = module ? `?module=${encodeURIComponent(module)}` : '';
    return fetchAPI(`/rab-groups/${id}${query}`, { method: 'DELETE', headers: authHeaders() });
  },
};
