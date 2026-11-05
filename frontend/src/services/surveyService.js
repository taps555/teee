// src/services/surveyService.js
import { fetchAPI } from './api';

const BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');

export const surveyService = {
  // Ambil semua survey milik sebuah project
  getByProjectId: (projectId) =>
    fetchAPI(`/projects/${projectId}/surveys`),

  // Buat survey baru (FormData: field surveyData + foto photo_{aIdx}_{pIdx})
  create: (projectId, formData) =>
    fetchAPI(`/projects/${projectId}/surveys`, {
      method: 'POST',
      body: formData,
    }),

  // Update survey (FormData)
  update: (surveyId, formData) =>
    fetchAPI(`/surveys/${surveyId}`, {
      method: 'PUT',
      body: formData,
    }),

  // Hapus survey
  delete: (surveyId) =>
    fetchAPI(`/surveys/${surveyId}`, { method: 'DELETE' }),

  // PDF authenticated: browser <a href> tidak dapat mengirim Authorization.
  openPdf: async (surveyId, mode = 'view') => {
    const token = localStorage.getItem('token');
    const path = mode === 'download' ? 'download' : 'view';
    const response = await fetch(`${BASE_URL}/api/surveys/${surveyId}/pdf/${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error || `Gagal memuat PDF (${response.status}).`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    if (mode === 'download') {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `survey-${surveyId}.pdf`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  },

  // Hasil desain 3D per project: screenshot/render + link Google Drive.
  get3dResult: (projectId) =>
    fetchAPI(`/projects/${projectId}/survey-3d`),

  save3dResult: (projectId, formData) =>
    fetchAPI(`/projects/${projectId}/survey-3d`, {
      method: 'PUT',
      body: formData,
    }),
};
