export const parseBuktiGambar = (value) => {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string' && v);
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string' && v) : [];
    } catch {
      return [];
    }
  }
  return [];
};

export const isPdfUrl = (url) => /\.pdf($|\?)/i.test(String(url || ''));
