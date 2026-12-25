import { fetchAPI } from './api';

export const materialRequestPelaksanaService = {
  getBoard: (projectId) =>
    fetchAPI(`/kelola-material/board?projectId=${encodeURIComponent(projectId)}`),

  getRequests: (projectId) =>
    fetchAPI(`/kelola-material/requests?projectId=${encodeURIComponent(projectId)}`),

  createRequest: (payload) =>
    fetchAPI('/kelola-material/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDate: (headerId, tanggalDibutuhkan) =>
    fetchAPI(`/kelola-material/requests/${headerId}/tanggal`, {
      method: 'PUT',
      body: JSON.stringify({ tanggalDibutuhkan }),
    }),

  cancelItems: (headerId, itemIds) =>
    fetchAPI(`/kelola-material/requests/${headerId}/cancel-items`, {
      method: 'POST',
      body: JSON.stringify({ itemIds }),
    }),

  cancelRequest: (headerId) =>
    fetchAPI(`/kelola-material/requests/${headerId}/cancel`, {
      method: 'POST',
    }),
};
