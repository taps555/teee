import { fetchAPI } from './api';
import { openAuthenticatedDocument } from './authenticatedDocumentService';

const API_ORIGIN = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '').replace(/\/$/, '');

export const designQuotationService = {
  getByProjectId: (projectId) =>
    fetchAPI(`/projects/${projectId}/design-quotations`),

  create: (projectId, payload) =>
    fetchAPI(`/projects/${projectId}/design-quotations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  update: (id, payload) =>
    fetchAPI(`/design-quotations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  remove: (id) =>
    fetchAPI(`/design-quotations/${id}`, { method: 'DELETE' }),

  openPdfView: (id) => openAuthenticatedDocument(`${API_ORIGIN}/api/design-quotations/${id}/pdf/view`),
  downloadPdf: (id) => openAuthenticatedDocument(`${API_ORIGIN}/api/design-quotations/${id}/pdf/download`, { download: true, filename: `design-quotation-${id}.pdf` }),
};
