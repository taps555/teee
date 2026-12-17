// src/services/rabService.js
import { fetchAPI } from './api';

const authHeaders = () => {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export const rabService = {
  // Ambil semua item RAB untuk project tertentu
  getByProjectId: (projectId, discipline = '', workCategoryId = null) => {
    const params = new URLSearchParams();
    if (workCategoryId) params.set('workCategoryId', workCategoryId);
    else if (discipline) params.set('discipline', discipline);
    const query = params.toString();
    return fetchAPI(`/projects/${projectId}/rab-items${query ? `?${query}` : ''}`, { headers: authHeaders() });
  },

  // Update RAB item (modal, overhead %, rincian komponen)
  // Komponen AHSP satu item RAB (list tidak lagi mengirim komponen).
  getComponents: (id) =>
    fetchAPI(`/rab-items/${id}/components`, { headers: authHeaders() }),

  update: (id, data) =>
    fetchAPI(`/rab-items/${id}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify(data),
    }),

  // Simpan ringkasan spesifikasi banyak sub baris dalam satu request.
  bulkUpdateSpecification: (items) =>
    fetchAPI('/rab-items/bulk-specification', {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ items }),
    }),

  // Hapus single RAB item
  delete: (id) =>
    fetchAPI(`/rab-items/${id}`, { method: 'DELETE', headers: authHeaders() }),

  // Hapus massal RAB items
  deleteBulk: (ids) =>
    fetchAPI(`/rab-items/bulk-delete`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ ids }),
    }),

  // Switch Job Type (Suntik AHSP ke RAB Item).
  // Setelah AHSP ditarik, breakdown OH ditulis ulang agar tiga komponen tidak
  // runtuh menjadi satu nilai operasional.
  switchJob: async (id, newJobTypeId, ohBreakdown, ahspDiscipline, workCategoryId) => {
    const totalOh = ohBreakdown
      ? Number(ohBreakdown.operationalPercent || 0) +
        Number(ohBreakdown.wastePercent || 0) +
        Number(ohBreakdown.profitPercent || 0)
      : undefined;
    const switched = await fetchAPI(`/rab-items/${id}/switch-job`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ newJobTypeId, customOverhead: totalOh, ahspDiscipline, workCategoryId }),
    });
    if (ohBreakdown) {
      await fetchAPI(`/rab-items/${id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(ohBreakdown),
      });
    }
    return switched;
  },

  // Sinkron harga master (bahan/alat/jasa) ke RAB project ini.
  // dryRun=true → hanya preview, tidak menulis.
  // componentIds → hanya komponen yang dipilih yang ikut disinkron.
  syncMasterPrices: (projectId, dryRun = true, componentIds = null) =>
    fetchAPI(`/projects/${projectId}/rab/sync-master-prices?dryRun=${dryRun ? 'true' : 'false'}`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ componentIds: Array.isArray(componentIds) ? componentIds : undefined }),
    }),

  // Riwayat sinkron harga master (untuk panel undo).
  syncMasterHistory: (projectId, limit = 5) =>
    fetchAPI(`/projects/${projectId}/rab/sync-master-prices/history?limit=${limit}`, {
      headers: authHeaders(),
    }),

  // Batalkan satu aksi sinkron harga master.
  undoSyncMaster: (projectId, historyId) =>
    fetchAPI(`/projects/${projectId}/rab/sync-master-prices/undo/${historyId}`, {
      method: 'POST',
      headers: authHeaders(),
    }),

  // Bulk price update — OH selalu tiga komponen + opsional target PO manual.
  bulkPrice: async (ids, rapUnitPrice, ohBreakdown, manualPoTarget) => {
    const body = {
      ...(rapUnitPrice !== undefined ? { rapUnitPrice } : {}),
      ...(ohBreakdown || {}),
      ...(manualPoTarget !== undefined ? { manualPoTarget } : {}),
    };
    const promises = ids.map(id =>
      fetchAPI(`/rab-items/${id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(body),
      })
    );
    return Promise.all(promises);
  },

  // Bulk switch job — setelah AHSP ditarik, simpan breakdown OH per item.
  bulkSwitchJob: async (
    ids,
    newJobTypeId,
    ohBreakdown,
    ahspDiscipline,
    workCategoryId,
  ) => {
    const totalOh = ohBreakdown
      ? Number(ohBreakdown.operationalPercent || 0) +
        Number(ohBreakdown.wastePercent || 0) +
        Number(ohBreakdown.profitPercent || 0)
      : undefined;
    const switched = await Promise.all(ids.map(id =>
      fetchAPI(`/rab-items/${id}/switch-job`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          newJobTypeId,
          customOverhead: totalOh,
          ahspDiscipline,
          workCategoryId,
        }),
      })
    ));
    if (ohBreakdown) {
      await Promise.all(ids.map(id =>
        fetchAPI(`/rab-items/${id}`, {
          method: 'PUT',
          headers: authHeaders(),
          body: JSON.stringify(ohBreakdown),
        })
      ));
    }
    return switched;
  },

  // Bulk price by name in project
  bulkPriceByName: (projectId, name, newUnitPrice) =>
    fetchAPI(`/projects/${projectId}/rab-items/bulk-price-by-name`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ name, newUnitPrice }),
    }),
};
