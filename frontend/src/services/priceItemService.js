import { fetchAPI } from './api';

// Master bahan/jasa/alat (PriceItem). Identik gaya dengan service lain:
// list + CRUD + filter "All Item" (type kosong = semua).

const cleanParams = (params = {}) => {
  const clean = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') clean[key] = value;
  }
  return clean;
};

export const priceItemService = {
  list: (params = {}) =>
    fetchAPI(`/price-items?${new URLSearchParams(cleanParams(params)).toString()}`),

  get: (id) =>
    fetchAPI(`/price-items/${id}`),

  createFromRab: (payload) =>
    fetchAPI('/jobs/from-rab', { method: 'POST', body: JSON.stringify(payload) }),

  create: (payload) =>
    fetchAPI('/price-items', { method: 'POST', body: JSON.stringify(payload) }),

  update: (id, payload) =>
    fetchAPI(`/price-items/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),

  remove: (id) =>
    fetchAPI(`/price-items/${id}`, { method: 'DELETE' }),

  // Hapus banyak item master sekaligus. Item yang masih dipakai komponen
  // HSPK/RAB dilewati oleh backend dan dilaporkan di data.skipped.
  removeBulk: (ids = []) =>
    fetchAPI('/price-items/bulk', {
      method: 'DELETE',
      body: JSON.stringify({ ids }),
    }),
};
