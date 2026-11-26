import { fetchAPI } from './api';

const RAW_API = import.meta.env.VITE_API_URL || '';
const API_ORIGIN = RAW_API.replace(/\/api\/?$/, '').replace(/\/$/, '');

const authHeader = () => ({
  Authorization: `Bearer ${localStorage.getItem('token') || ''}`,
});

export const documentExportService = {
  getCatalog: (projectId) =>
    fetchAPI(`/projects/${projectId}/document-export/catalog`),

  /**
   * Minta file Excel gabungan lalu kembalikan blob-nya.
   * Memakai fetch langsung (bukan fetchAPI) karena butuh response.blob().
   */
  downloadBundle: async (projectId, payload) => {
    const response = await fetch(`${API_ORIGIN}/api/projects/${projectId}/document-export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      let message = 'Gagal membuat file unduhan.';
      try {
        const data = await response.json();
        if (data?.error) message = data.error;
      } catch {
        /* respons bukan JSON */
      }
      throw new Error(message);
    }
    return response.blob();
  },
};
