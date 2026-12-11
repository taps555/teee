import {
  buildApiUrl,
  parseJsonSafe,
  sanitizeFilePart,
  formatFilenameDate,
} from "./utils";
import { openAuthenticatedDocument, previewAuthenticatedPdf } from "./authenticatedDocumentService";

const rawApi = (import.meta.env.VITE_API_URL || "")
  .replace(/\/api\/?$/, "")
  .replace(/\/$/, "");
const API_BASE_URL = rawApi ? `${rawApi}/api` : "/api";

const EXPORT_TYPE_LABEL = {
  daily: "Harian",
  weekly: "Mingguan",
  monthly: "Bulanan",
  overall: "Keseluruhan",
};

function buildJoinOpnameSubconExportFilename({
  projectName,
  projectId,
  categoryCode,
  subCategoryCode,
  date,
  type,
  ext,
}) {
  const projectPart =
    sanitizeFilePart(projectName) || sanitizeFilePart(projectId) || "Project";
  const catPart = categoryCode
    ? sanitizeFilePart(categoryCode).toUpperCase()
    : "";
  const subPart = subCategoryCode
    ? sanitizeFilePart(subCategoryCode).toUpperCase()
    : "";
  const typePart = EXPORT_TYPE_LABEL[type] || "Harian";
  const datePart = formatFilenameDate(date);
  const parts = [
    "Join_Opname_Subcon",
    projectPart,
    catPart,
    subPart,
    typePart,
    datePart,
  ].filter(Boolean);
  return `${parts.join("_")}.${ext}`;
}

async function handleResponse(response) {
  const json = await parseJsonSafe(response);
  if (!response.ok) {
    throw new Error(json?.error || json?.message || `Error status ${response.status}`);
  }
  return json;
}

export const joinOpnameSubconService = {
  getAuthHeaders: () => {
    const token = localStorage.getItem("token");
    return token ? { Authorization: `Bearer ${token}` } : {};
  },

  getProjects: async () => {
    const response = await fetch(
      buildApiUrl(API_BASE_URL, "/projects", { includeProgress: "false" }),
      { headers: joinOpnameSubconService.getAuthHeaders() },
    );
    return handleResponse(response);
  },

  getJoinOpnameSubcon: async (projectId, workCategoryId = "", workSubCategoryId = "") => {
    const params = {};
    if (workCategoryId) params.workCategoryId = workCategoryId;
    if (workSubCategoryId) params.workSubCategoryId = workSubCategoryId;

    const response = await fetch(
      buildApiUrl(API_BASE_URL, `/projects/${projectId}/join-opname-subcon`, params),
      { headers: joinOpnameSubconService.getAuthHeaders() },
    );
    return handleResponse(response);
  },

  updateProgress: async (spkContractId, poJasaItemId, date, progressPercent, files = null) => {
    const formData = new FormData();
    formData.append("date", date);
    formData.append("progressPercent", progressPercent);

    if (files && files.length > 0) {
      const { compressFiles } = await import("../utils/imageCompression.js");
      const compressedFiles = await compressFiles(files);
      for (let i = 0; i < compressedFiles.length; i++) {
        formData.append("foto", compressedFiles[i]);
      }
    }

    const response = await fetch(
      buildApiUrl(
        API_BASE_URL,
        `/join-opname-subcon/${spkContractId}/${poJasaItemId}/progress`,
      ),
      {
        method: "PUT",
        body: formData,
        headers: joinOpnameSubconService.getAuthHeaders(),
      },
    );
    return handleResponse(response);
  },

  updateNonSubconProgress: async (rabItemId, date, progressPercent, files = null) => {
    const formData = new FormData();
    formData.append("date", date);
    formData.append("progressPercent", progressPercent);

    if (files && files.length > 0) {
      const { compressFiles } = await import("../utils/imageCompression.js");
      const compressedFiles = await compressFiles(files);
      for (let i = 0; i < compressedFiles.length; i++) {
        formData.append("foto", compressedFiles[i]);
      }
    }

    const response = await fetch(
      buildApiUrl(
        API_BASE_URL,
        `/join-opname-subcon/non-subcon/${rabItemId}/progress`,
      ),
      {
        method: "PUT",
        body: formData,
        headers: joinOpnameSubconService.getAuthHeaders(),
      },
    );
    return handleResponse(response);
  },

  deleteProgressPhoto: async (spkContractId, poJasaItemId, date, photoUrl) => {
    const response = await fetch(
      buildApiUrl(
        API_BASE_URL,
        `/join-opname-subcon/${spkContractId}/${poJasaItemId}/progress/photo`,
      ),
      {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...joinOpnameSubconService.getAuthHeaders(),
        },
        body: JSON.stringify({ date, photoUrl }),
      },
    );
    return handleResponse(response);
  },

  deleteNonSubconProgressPhoto: async (rabItemId, date, photoUrl) => {
    const response = await fetch(
      buildApiUrl(
        API_BASE_URL,
        `/join-opname-subcon/non-subcon/${rabItemId}/progress/photo`,
      ),
      {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...joinOpnameSubconService.getAuthHeaders(),
        },
        body: JSON.stringify({ date, photoUrl }),
      },
    );
    return handleResponse(response);
  },

  exportPdf: (
    projectId,
    workCategoryId,
    date,
    type = "daily",
    workSubCategoryId = null,
    meta = {},
  ) => {
    const params = {};
    if (workCategoryId) params.workCategoryId = workCategoryId;
    if (workSubCategoryId) params.workSubCategoryId = workSubCategoryId;
    if (date) params.date = date;
    if (type) params.type = type;

    const url = buildApiUrl(
      API_BASE_URL,
      `/projects/${projectId}/join-opname-subcon/export/pdf`,
      params,
    );
    const filename = buildJoinOpnameSubconExportFilename({
      projectName: meta.projectName,
      projectId,
      categoryCode: meta.categoryCode,
      subCategoryCode: meta.subCategoryCode,
      date,
      type,
      ext: "pdf",
    });
    return previewAuthenticatedPdf(url, { filename });
  },

  exportExcel: (
    projectId,
    date,
    type = "daily",
    monthStr = null,
    meta = {},
    workCategoryId = null,
  ) => {
    const params = {};
    if (date) params.date = date;
    if (type) params.type = type;
    if (monthStr) params.month = monthStr;
    if (workCategoryId === "__NON_SUBCON__") {
      params.workCategoryId = workCategoryId;
    }

    const url = buildApiUrl(
      API_BASE_URL,
      `/projects/${projectId}/join-opname-subcon/export/excel`,
      params,
    );
    const filename = buildJoinOpnameSubconExportFilename({
      projectName: meta.projectName,
      projectId,
      categoryCode:
        workCategoryId === "__NON_SUBCON__"
          ? meta.categoryCode || "NON_SUBCON"
          : undefined,
      date,
      type,
      ext: "xlsx",
    });
    return openAuthenticatedDocument(url, { download: true, filename });
  },
};
