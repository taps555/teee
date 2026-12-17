// src/services/projectService.js
import { fetchAPI } from './api';

export const projectService = {
  // Get all projects
  getAll: () => fetchAPI('/projects'),

  // Get single project
  getById: (id) => fetchAPI(`/projects/${id}`),

  // Check survey status for a project
  getSurveys: (projectId) => fetchAPI(`/projects/${projectId}/surveys`),

  // Create new project
  create: (projectData) =>
    fetchAPI('/projects', {
      method: 'POST',
      body: JSON.stringify(projectData),
    }),

  // Update project
  update: (id, projectData) =>
    fetchAPI(`/projects/${id}`, {
      method: 'PUT',
      body: JSON.stringify(projectData),
    }),

  // Upload/Ganti cover image project
  uploadCover: (id, file) => {
    const formData = new FormData();
    formData.append('cover', file);
    return fetchAPI(`/projects/${id}/cover`, {
      method: 'POST',
      body: formData,
    });
  },

  // Hapus cover image project (kembali ke placeholder)
  deleteCover: (id) =>
    fetchAPI(`/projects/${id}/cover`, {
      method: 'DELETE',
    }),

  // Simpan konfigurasi kategori pekerjaan per proyek
  updateCategories: (id, categories) =>
    fetchAPI(`/projects/${id}/categories`, {
      method: 'PUT',
      body: JSON.stringify({ categories }),
    }),

  // Duplikat project (hanya BV + RAB)
  duplicate: (id) =>
    fetchAPI(`/projects/${id}/duplicate`, {
      method: 'POST',
    }),

  // Delete project
  delete: (id) =>
    fetchAPI(`/projects/${id}`, {
      method: 'DELETE',
    }),
};
