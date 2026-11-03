import { fetchAPI } from './api';

// Fallback untuk open new tab (karena fetchAPI dipakai untuk async/await fetch)
const rawApi = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');
const API_URL = rawApi ? `${rawApi}/api` : '/api';

const downloadPdfBlob = async (url) => {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  const res = await fetch(url, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (!res.ok) throw new Error('Gagal mengunduh PDF (' + res.status + ')');
  const blob = await res.blob();
  window.open(URL.createObjectURL(blob), '_blank');
};

export const complaintService = {
  getComplaintsByProject: async (projectId) => {
    return fetchAPI(`/projects/${projectId}/complaints`);
  },

  getComplaintById: async (id) => {
    return fetchAPI(`/complaints/${id}`);
  },

  createComplaint: async (projectId, formData) => {
    return fetchAPI(`/projects/${projectId}/complaints`, {
      method: 'POST',
      body: formData,
      // fetchAPI secara otomatis mengatur boundary untuk multipart/form-data
    });
  },

  updateComplaint: async (id, formData) => {
    return fetchAPI(`/complaints/${id}`, {
      method: 'PUT',
      body: formData,
    });
  },

  deleteComplaint: async (id) => {
    return fetchAPI(`/complaints/${id}`, {
      method: 'DELETE',
    });
  },

  downloadPdf: (id) => downloadPdfBlob(`${API_URL}/complaints/${id}/pdf/view`),

  downloadBast2Pdf: (id) => downloadPdfBlob(`${API_URL}/complaints2/${id}/pdf/view`),

  // (Deprecated) previously generate PDF directly, now use createBast2
  generateBast2Pdf: async (id, formData) => {
    const params = new URLSearchParams(formData).toString();
    downloadPdfBlob(`${API_URL}/complaints/${id}/bast2/pdf?${params}`);
  },

  // --- NEW: BAST 2 History API ---
  getBast2List: async (projectId) => {
    return fetchAPI(`/projects/${projectId}/bast2`);
  },

  createBast2: async (projectId, complaintReportId, formData) => {
    return fetchAPI(`/projects/${projectId}/bast2`, {
      method: 'POST',
      body: JSON.stringify({
        complaintReportId,
        ...formData
      }),
      headers: {
        'Content-Type': 'application/json'
      }
    });
  },

  deleteBast2: async (bast2Id) => {
    return fetchAPI(`/bast2/${bast2Id}`, {
      method: 'DELETE',
    });
  },

  viewSavedBast2Pdf: (bast2Id) => downloadPdfBlob(`${API_URL}/bast2/${bast2Id}/pdf`)
};