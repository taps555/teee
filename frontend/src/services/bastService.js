import { fetchAPI } from './api';
import { openAuthenticatedDocument } from './authenticatedDocumentService';

const rawApi = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');
const API_BASE_URL = rawApi ? `${rawApi}/api` : '/api';

export const bastService = {
  // Ambil list BAST berdasarkan project
  getBastList: (projectId) => 
    fetchAPI(`/projects/${projectId}/bast`),

  // Buat BAST baru (menggunakan FormData karena ada file foto)
  createBast: (projectId, formData) => 
    fetchAPI(`/projects/${projectId}/bast`, {
      method: 'POST',
      body: formData,
    }),

  // Update BAST (menggunakan FormData)
  updateBast: (id, formData) => 
    fetchAPI(`/bast/${id}`, {
      method: 'PUT',
      body: formData,
    }),

  // Hapus BAST
  deleteBast: (id) => 
    fetchAPI(`/bast/${id}`, {
      method: 'DELETE',
    }),

  openPdfView: (id) => openAuthenticatedDocument(`${API_BASE_URL}/bast/${id}/pdf/view`),
  downloadPdf: (id) => openAuthenticatedDocument(`${API_BASE_URL}/bast/${id}/pdf/download`, { download: true, filename: `bast-${id}.pdf` }),
};
