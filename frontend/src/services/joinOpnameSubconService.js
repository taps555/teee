import { buildApiUrl, parseJsonSafe } from "./utils";

const rawApi = (import.meta.env.VITE_API_URL || "")
  .replace(/\/api\/?$/, "")
  .replace(/\/$/, "");
const API_BASE_URL = rawApi ? `${rawApi}/api` : "/api";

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
};
