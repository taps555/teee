// src/services/workCategoryService.js
import { fetchAPI } from './api';

export const workCategoryService = {
  // GET /api/work-categories — daftar semua kategori
  getAll: () => fetchAPI('/work-categories'),

  // POST /api/work-categories — buat kategori baru
  create: (data) =>
    fetchAPI('/work-categories', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // PUT /api/work-categories/:id — update kategori
  update: (id, data) =>
    fetchAPI(`/work-categories/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  // GET /api/work-categories/:id/references — ringkasan dampak hapus
  getReferences: (id) => fetchAPI(`/work-categories/${id}/references`),

  // Subkategori merupakan master global yang selalu berada di bawah kategori.
  getSubcategories: (categoryId) =>
    fetchAPI(`/work-categories/${categoryId}/subcategories`),

  createSubcategory: (categoryId, data) =>
    fetchAPI(`/work-categories/${categoryId}/subcategories`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateSubcategory: (categoryId, id, data) =>
    fetchAPI(`/work-categories/${categoryId}/subcategories/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  getSubcategoryReferences: (categoryId, id) =>
    fetchAPI(`/work-categories/${categoryId}/subcategories/${id}/references`),

  removeSubcategory: (categoryId, id) =>
    fetchAPI(`/work-categories/${categoryId}/subcategories/${id}`, {
      method: 'DELETE',
    }),

  // DELETE /api/work-categories/:id — hapus permanen kategori
  remove: (id) => fetchAPI(`/work-categories/${id}`, { method: 'DELETE' }),

  // CRUD item HSPK/AHSP yang sudah diimpor sebagai JobType.
  createJob: (data) => fetchAPI('/jobs', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  updateJob: (id, data) => fetchAPI(`/jobs/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  }),
  getJob: (id) => fetchAPI(`/jobs/${id}`),
  removeJob: (id) => fetchAPI(`/jobs/${id}`, { method: 'DELETE' }),
  // Nonaktifkan banyak item HSPK sekaligus (arsip, bukan hapus permanen).
  removeJobBulk: (ids = []) => fetchAPI('/jobs/bulk', {
    method: 'DELETE',
    body: JSON.stringify({ ids }),
  }),
  getCodeOptions: (params = {}) => {
    const clean = {};
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') clean[key] = value;
    }
    return fetchAPI(`/jobs/code-options?${new URLSearchParams(clean).toString()}`);
  },
  searchJobs: (params = {}) => {
    const clean = {};
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') clean[key] = value;
    }
    return fetchAPI(`/jobs?${new URLSearchParams(clean).toString()}`);
  },
  searchPriceItems: (params = {}) => {
    const clean = {};
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') clean[key] = value;
    }
    return fetchAPI(`/price-items?${new URLSearchParams(clean).toString()}`);
  },
};
