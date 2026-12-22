import { fetchAPI } from './api';

const buildQuery = (params = {}) => {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      q.set(key, value);
    }
  });
  const s = q.toString();
  return s ? `?${s}` : '';
};

export const pengajuanTagihanService = {
  list: (params = {}) => fetchAPI(`/pengajuan-tagihan${buildQuery(params)}`),
  get: (id) => fetchAPI(`/pengajuan-tagihan/${id}`),

  create: (formData) =>
    fetchAPI('/pengajuan-tagihan', {
      method: 'POST',
      body: formData,
    }),

  update: (id, formData) =>
    fetchAPI(`/pengajuan-tagihan/${id}`, {
      method: 'PUT',
      body: formData,
    }),

  remove: (id) =>
    fetchAPI(`/pengajuan-tagihan/${id}`, {
      method: 'DELETE',
    }),

  listLabels: () => fetchAPI('/pengajuan-tagihan/labels'),

  getInboxFinance: () => fetchAPI('/pengajuan-tagihan/inbox-finance'),
  getInboxAtasan: () => fetchAPI('/pengajuan-tagihan/inbox-atasan'),

  createLabel: (nama) =>
    fetchAPI('/pengajuan-tagihan/labels', {
      method: 'POST',
      body: JSON.stringify({ nama }),
    }),

  deleteLabel: (id) =>
    fetchAPI(`/pengajuan-tagihan/labels/${id}`, {
      method: 'DELETE',
    }),
};
