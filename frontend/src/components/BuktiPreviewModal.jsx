import { X, Eye, FileText, Image as ImageIcon } from 'lucide-react';
import { fileUrl } from '../services/api';
import { parseBuktiGambar, isPdfUrl } from '../utils/buktiHelper';

/**
 * Modal preview bukti (invoice + gambar) untuk Pengajuan Tagihan.
 * Tidak auto-open — hanya tampil saat user klik tombol "Bukti"/"Lihat".
 * Gambar ditampilkan utuh (object-contain), tidak terpotong; klik untuk buka file asli.
 */
export default function BuktiPreviewModal({ row, onClose }) {
  if (!row) return null;

  const gambar = parseBuktiGambar(row.buktiGambar);
  const invoiceUrl = row.buktiInvoiceUrl || null;
  const judul = row.namaPengajuan || row.noInvoice || 'Pengajuan Tagihan';

  return (
    <div
      className="fixed inset-0 bg-black/80 z-[210] flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#14120e] border border-[#2a2a2a] rounded-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-4 border-b border-[#2a2a2a] flex items-center justify-between sticky top-0 bg-[#14120e] z-10">
          <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 pr-2">
            <Eye size={18} className="text-[#d4af37] shrink-0" />
            <span className="truncate">Preview Bukti — {judul}</span>
          </h3>
          <button className="text-[#888] hover:text-white shrink-0" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-5">
          <div>
            <p className="text-xs text-[#888] mb-2 flex items-center gap-1">
              <FileText size={13} /> Bukti Invoice
            </p>
            {invoiceUrl ? (
              isPdfUrl(invoiceUrl) ? (
                <>
                  <iframe
                    title="Bukti Invoice"
                    src={fileUrl(invoiceUrl)}
                    className="w-full h-[55vh] rounded-xl border border-[#2a2a2a] bg-white"
                  />
                  <a
                    href={fileUrl(invoiceUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block text-[11px] text-[#d4af37] underline mt-2"
                  >
                    Buka di tab baru
                  </a>
                </>
              ) : (
                <a href={fileUrl(invoiceUrl)} target="_blank" rel="noreferrer" title="Buka ukuran asli">
                  <img
                    src={fileUrl(invoiceUrl)}
                    alt="Bukti Invoice"
                    className="max-h-[60vh] max-w-full object-contain rounded-xl border border-[#2a2a2a] bg-black/40"
                  />
                </a>
              )
            ) : (
              <p className="text-xs text-[#666]">Tidak ada bukti invoice.</p>
            )}
          </div>

          <div>
            <p className="text-xs text-[#888] mb-2 flex items-center gap-1">
              <ImageIcon size={13} /> Bukti Gambar ({gambar.length})
            </p>
            {gambar.length > 0 ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {gambar.map((url) => (
                    <a
                      key={url}
                      href={fileUrl(url)}
                      target="_blank"
                      rel="noreferrer"
                      title="Buka ukuran asli"
                      className="block"
                    >
                      <img
                        src={fileUrl(url)}
                        alt="Bukti Gambar"
                        className="w-full h-36 sm:h-40 object-contain bg-black/40 rounded-xl border border-[#2a2a2a] hover:border-[#d4af37]/60 transition-colors"
                      />
                    </a>
                  ))}
                </div>
                <p className="text-[10px] text-[#666] mt-1.5">
                  Gambar ditampilkan utuh (tidak dipotong). Klik gambar untuk membuka ukuran asli.
                </p>
              </>
            ) : (
              <p className="text-xs text-[#666]">Tidak ada bukti gambar.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
