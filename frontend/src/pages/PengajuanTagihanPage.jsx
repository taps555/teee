import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  RefreshCw,
  Search,
  Clock,
  CheckCircle2,
  XCircle,
  Eye,
  Pencil,
  Trash2,
} from 'lucide-react';
import Header from '../components/Header';
import { useAuth } from '../hooks/useAuth';
import { useProjects } from '../hooks/useProjects';
import { pengajuanTagihanService } from '../services/pengajuanTagihanService';
import PengajuanTagihanModal from '../components/PengajuanTagihanModal';
import BuktiPreviewModal from '../components/BuktiPreviewModal';
import { parseBuktiGambar } from '../utils/buktiHelper';
import { toast, confirmDialog } from '../components/ToastHost';

const fmtRp = (n) =>
  'Rp ' + Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 0 });

const LAIN_LAIN_VALUE = '__LAIN_LAIN__';

const projectLabel = (row) => {
  if (row?.project?.name) return row.project.name;
  const manual = String(row?.projectNamaManual || '').trim();
  return manual ? `Lain-lain: ${manual}` : '-';
};

const fmtTgl = (d) =>
  d
    ? new Date(d).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : '-';

const STATUS_META = {
  PENDING: {
    label: 'Menunggu Finance',
    badge: 'bg-yellow-500/10 text-yellow-300 border-yellow-500/30',
    dot: 'bg-yellow-400',
  },
  APPROVED_FINANCE: {
    label: 'Menunggu Owner',
    badge: 'bg-blue-500/10 text-blue-300 border-blue-500/30',
    dot: 'bg-blue-400',
  },
  APPROVED: {
    label: 'Selesai',
    badge: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
    dot: 'bg-emerald-400',
  },
  REJECTED: {
    label: 'Ditolak',
    badge: 'bg-red-500/10 text-red-300 border-red-500/30',
    dot: 'bg-red-400',
  },
};

export default function PengajuanTagihanPage() {
  const { user } = useAuth();
  const { projects } = useProjects();
  const role = user?.role || '';
  const canManage = ['PELAKSANA', 'OWNER', 'ADMIN'].includes(role);

  const [rows, setRows] = useState([]);
  const [labels, setLabels] = useState([]);
  const [loading, setLoading] = useState(true);

  const [filterProject, setFilterProject] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [scope, setScope] = useState('all'); // all | mine
  const [search, setSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState(null);
  const [previewRow, setPreviewRow] = useState(null);

  const loadLabels = useCallback(async () => {
    try {
      const data = await pengajuanTagihanService.listLabels();
      setLabels(Array.isArray(data) ? data : []);
    } catch (err) {
      toast.error(err.message || 'Gagal memuat daftar label.');
    }
  }, []);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (filterProject !== 'all') params.projectId = filterProject;
      if (filterStatus !== 'all') params.status = filterStatus;
      if (scope === 'mine') params.mine = '1';
      const data = await pengajuanTagihanService.list(params);
      setRows(Array.isArray(data) ? data : []);
    } catch (err) {
      toast.error(err.message || 'Gagal memuat pengajuan tagihan.');
    } finally {
      setLoading(false);
    }
  }, [filterProject, filterStatus, scope]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadLabels();
  }, [loadLabels]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRows();
  }, [loadRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const fields = [
        row.namaPengajuan,
        row.labelNama,
        row.noInvoice,
        row.project?.name,
        row.projectNamaManual,
        row.pengaju?.name,
        row.keterangan,
      ]
        .filter(Boolean)
        .map((v) => String(v).toLowerCase());
      return fields.some((v) => v.includes(q));
    });
  }, [rows, search]);

  const stats = useMemo(() => {
    const base = { PENDING: 0, APPROVED_FINANCE: 0, APPROVED: 0, REJECTED: 0 };
    rows.forEach((r) => {
      if (base[r.approvalStatus] !== undefined) base[r.approvalStatus] += 1;
    });
    return base;
  }, [rows]);

  const openCreate = () => {
    setEditingRow(null);
    setModalOpen(true);
  };

  const openEdit = (row) => {
    setEditingRow(row);
    setModalOpen(true);
  };

  const handleSave = async (formData) => {
    if (editingRow?.id) {
      await pengajuanTagihanService.update(editingRow.id, formData);
      toast.success('Pengajuan tagihan berhasil dikirim ulang.');
    } else {
      await pengajuanTagihanService.create(formData);
      toast.success('Pengajuan tagihan berhasil diajukan.');
    }
    await loadRows();
  };

  const handleDelete = async (row) => {
    const ok = await confirmDialog(
      `Hapus permanen pengajuan "${row.namaPengajuan || row.noInvoice}"? File bukti juga akan dihapus.`,
    );
    if (!ok) return;
    try {
      await pengajuanTagihanService.remove(row.id);
      toast.success('Pengajuan tagihan dihapus permanen.');
      await loadRows();
    } catch (err) {
      toast.error(err.message || 'Gagal menghapus pengajuan tagihan.');
    }
  };

  const handleCreateLabel = async (nama) => {
    const res = await pengajuanTagihanService.createLabel(nama);
    await loadLabels();
    return res?.data;
  };

  const handleDeleteLabel = async (id) => {
    await pengajuanTagihanService.deleteLabel(id);
    await loadLabels();
  };

  return (
    <div className="min-h-screen bg-[#0c0b09] text-[#f2ead9]">
      <Header />
      <div className="px-5 md:px-10 pb-12">
        {/* HEADER */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <div>
            <p className="text-[#888] text-xs uppercase tracking-wider mb-1">
              Pelaksanaan • Pengajuan
            </p>
            <h1 className="text-2xl md:text-3xl font-bold">Pengajuan Tagihan</h1>
            <p className="text-[#888] text-sm mt-1">
              Pengajuan tagihan di luar kontrak SPK Subcon. Setelah diajukan, data masuk ke
              Invoice Operasional untuk dilengkapi Finance lalu melewati 2 tahap approval.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start md:self-auto w-full md:w-auto">
            <button
              onClick={loadRows}
              className="flex-1 md:flex-none justify-center flex items-center gap-2 px-4 py-2 rounded-xl border border-[#2a2a2a] bg-[#14120e] hover:border-[#d4af37]/60 transition-all text-sm"
            >
              <RefreshCw size={16} className={loading ? 'animate-spin text-[#d4af37]' : 'text-[#888]'} />
              Segarkan
            </button>
            {canManage && (
              <button
                onClick={openCreate}
                className="flex-1 md:flex-none justify-center flex items-center gap-2 px-4 py-2 rounded-xl bg-[#d4af37] text-[#0c0b09] font-semibold text-sm hover:bg-[#e3be4d] transition-all"
              >
                <Plus size={16} /> Buat Pengajuan
              </button>
            )}
          </div>
        </div>

        {/* STAT CARDS */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
          <StatCard
            icon={Clock}
            label="Menunggu Finance"
            value={stats.PENDING}
            color="text-yellow-300"
          />
          <StatCard
            icon={Clock}
            label="Menunggu Owner"
            value={stats.APPROVED_FINANCE}
            color="text-blue-300"
          />
          <StatCard
            icon={CheckCircle2}
            label="Selesai"
            value={stats.APPROVED}
            color="text-emerald-300"
          />
          <StatCard
            icon={XCircle}
            label="Ditolak"
            value={stats.REJECTED}
            color="text-red-300"
          />
        </div>

        {/* FILTERS */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
          <div className="flex w-full sm:w-auto items-center justify-center bg-[#1a1814] p-1 rounded-xl border border-[#2e2a22]">
            <button
              onClick={() => setScope('all')}
              className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                scope === 'all' ? 'bg-[#d4af37] text-black font-semibold' : 'text-[#888] hover:text-white'
              }`}
            >
              Semua Pengajuan
            </button>
            <button
              onClick={() => setScope('mine')}
              className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                scope === 'mine' ? 'bg-[#d4af37] text-black font-semibold' : 'text-[#888] hover:text-white'
              }`}
            >
              Pengajuan Saya
            </button>
          </div>

          <select
            value={filterProject}
            onChange={(e) => setFilterProject(e.target.value)}
            className="flex-1 min-w-[140px] sm:flex-none bg-[#1a1814] border border-[#2a2a2a] rounded-xl px-3 py-2 text-sm"
          >
            <option value="all">Semua Project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value={LAIN_LAIN_VALUE}>Project Lain-Lain</option>
          </select>

          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="flex-1 min-w-[140px] sm:flex-none bg-[#1a1814] border border-[#2a2a2a] rounded-xl px-3 py-2 text-sm"
          >
            <option value="all">Semua Status</option>
            <option value="PENDING">Menunggu Finance</option>
            <option value="APPROVED_FINANCE">Menunggu Owner</option>
            <option value="APPROVED">Selesai</option>
            <option value="REJECTED">Ditolak</option>
          </select>

          <div className="relative w-full sm:flex-1 sm:w-auto sm:min-w-[200px]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#666]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama pengajuan / label / project..."
              className="w-full pl-9 pr-3 py-2 bg-[#1a1814] border border-[#2a2a2a] rounded-xl text-sm outline-none focus:border-[#d4af37]"
            />
          </div>
        </div>

        {/* TABLE (desktop) */}
        <div className="hidden md:block bg-[#14120e] border border-[#23211d] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="bg-[#1a1814] text-[#888] uppercase text-[11px] tracking-wider">
                  <th className="px-4 py-3 text-left">Pengajuan</th>
                  <th className="px-4 py-3 text-left">Project</th>
                  <th className="px-4 py-3 text-left">Label</th>
                  <th className="px-4 py-3 text-right">Nominal</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3 text-center">Bukti</th>
                  <th className="px-4 py-3 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="text-center py-10 text-[#777]">
                      Memuat data...
                    </td>
                  </tr>
                ) : filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center py-10 text-[#777]">
                      Belum ada pengajuan tagihan.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const meta = STATUS_META[row.approvalStatus] || STATUS_META.PENDING;
                    const hasBukti = Boolean(row.buktiInvoiceUrl) || parseBuktiGambar(row.buktiGambar).length > 0;
                    return (
                      <tr key={row.id} className="border-t border-[#23211d] hover:bg-white/[0.02]">
                        <td className="px-4 py-3 align-top">
                          <div className="font-semibold text-white">
                            {row.namaPengajuan || '-'}
                          </div>
                          <div className="text-[11px] text-[#777]">
                            {row.noInvoice} • {fmtTgl(row.tanggal)}
                          </div>
                          {row.pengaju?.name && (
                            <div className="text-[10px] text-[#888] mt-0.5">
                              Pengaju: <span className="text-[#d4af37]">{row.pengaju.name}</span>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top text-[#ddd]">
                          {projectLabel(row)}
                        </td>
                        <td className="px-4 py-3 align-top">
                          <span className="inline-flex px-2 py-0.5 rounded-md text-[11px] bg-[#23201b] text-[#d4af37] border border-[#4a4231]">
                            {row.labelNama || row.jenisBiaya || '-'}
                          </span>
                        </td>
                        <td className="px-4 py-3 align-top text-right text-emerald-300 font-semibold">
                          {fmtRp(row.jumlahTagihan)}
                        </td>
                        <td className="px-4 py-3 align-top text-center">
                          <span
                            className={`inline-flex px-2.5 py-1 rounded-full border text-[11px] font-semibold ${meta.badge}`}
                          >
                            {meta.label}
                          </span>
                          {row.approvalStatus === 'REJECTED' && row.rejectReason && (
                            <div className="text-[10px] text-red-300/90 mt-1 max-w-[180px] mx-auto">
                              Alasan: {row.rejectReason}
                            </div>
                          )}
                          {row.verifiedBy?.name && row.approvalStatus !== 'PENDING' && (
                            <div className="text-[10px] text-blue-400 mt-0.5">
                              Finance: {row.verifiedBy.name}
                            </div>
                          )}
                          {row.approvedBy?.name && (
                            <div className="text-[10px] text-emerald-400 mt-0.5">
                              Owner: {row.approvedBy.name}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 align-top text-center">
                          <button
                            disabled={!hasBukti}
                            onClick={() => setPreviewRow(row)}
                            className="px-2.5 py-1.5 rounded-lg border border-purple-500/40 text-purple-300 hover:bg-purple-500/10 text-xs font-semibold disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <Eye size={12} className="inline mr-1" /> Lihat
                          </button>
                        </td>
                        <td className="px-4 py-3 align-top text-center">
                          {row.approvalStatus === 'REJECTED' && canManage ? (
                            <div className="flex flex-wrap gap-1.5 justify-center">
                              <button
                                onClick={() => openEdit(row)}
                                className="px-2.5 py-1.5 rounded-lg border border-[#d4af37]/50 text-[#d4af37] hover:bg-[#d4af37]/10 text-xs font-semibold"
                              >
                                <Pencil size={12} className="inline mr-1" /> Edit
                              </button>
                              <button
                                onClick={() => handleDelete(row)}
                                className="px-2.5 py-1.5 rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/10 text-xs font-semibold"
                              >
                                <Trash2 size={12} className="inline mr-1" /> Hapus
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#555]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* CARD LIST (mobile) */}
        <div className="md:hidden space-y-3">
          {loading ? (
            <div className="text-center py-10 text-[#777] text-sm bg-[#14120e] border border-[#23211d] rounded-2xl">
              Memuat data...
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="text-center py-10 text-[#777] text-sm bg-[#14120e] border border-[#23211d] rounded-2xl">
              Belum ada pengajuan tagihan.
            </div>
          ) : (
            filteredRows.map((row) => {
              const meta = STATUS_META[row.approvalStatus] || STATUS_META.PENDING;
              const hasBukti =
                Boolean(row.buktiInvoiceUrl) || parseBuktiGambar(row.buktiGambar).length > 0;
              return (
                <div
                  key={row.id}
                  className="bg-[#14120e] border border-[#23211d] rounded-2xl p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-white break-words">
                        {row.namaPengajuan || '-'}
                      </div>
                      <div className="text-[11px] text-[#777]">
                        {row.noInvoice} • {fmtTgl(row.tanggal)}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 inline-flex px-2.5 py-1 rounded-full border text-[10px] font-semibold ${meta.badge}`}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <div className="text-xs text-[#ddd]">{projectLabel(row)}</div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex px-2 py-0.5 rounded-md text-[11px] bg-[#23201b] text-[#d4af37] border border-[#4a4231] max-w-[60%] truncate">
                      {row.labelNama || row.jenisBiaya || '-'}
                    </span>
                    <span className="text-emerald-300 font-semibold text-sm">
                      {fmtRp(row.jumlahTagihan)}
                    </span>
                  </div>

                  {row.pengaju?.name && (
                    <div className="text-[10px] text-[#888]">
                      Pengaju: <span className="text-[#d4af37]">{row.pengaju.name}</span>
                    </div>
                  )}

                  {row.approvalStatus === 'REJECTED' && row.rejectReason && (
                    <div className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-2.5 py-1.5">
                      Alasan ditolak: {row.rejectReason}
                    </div>
                  )}

                  {(hasBukti || (row.approvalStatus === 'REJECTED' && canManage)) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {hasBukti && (
                        <button
                          onClick={() => setPreviewRow(row)}
                          className="px-3 py-1.5 rounded-lg border border-purple-500/40 text-purple-300 text-xs font-semibold"
                        >
                          <Eye size={13} className="inline mr-1" /> Lihat Bukti
                        </button>
                      )}
                      {row.approvalStatus === 'REJECTED' && canManage && (
                        <>
                          <button
                            onClick={() => openEdit(row)}
                            className="px-3 py-1.5 rounded-lg border border-[#d4af37]/50 text-[#d4af37] text-xs font-semibold"
                          >
                            <Pencil size={13} className="inline mr-1" /> Edit
                          </button>
                          <button
                            onClick={() => handleDelete(row)}
                            className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-300 text-xs font-semibold"
                          >
                            <Trash2 size={13} className="inline mr-1" /> Hapus
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* MODAL BUAT / EDIT */}
      <PengajuanTagihanModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSave={handleSave}
        initialData={editingRow}
        projects={projects}
        labels={labels}
        onLabelCreated={handleCreateLabel}
        onLabelDeleted={handleDeleteLabel}
      />

      {/* MODAL PREVIEW BUKTI (tidak auto-open) */}
      <BuktiPreviewModal row={previewRow} onClose={() => setPreviewRow(null)} />
    </div>
  );
}

function StatCard({ icon: Icon, label, value, color }) {
  return (
    <div className="bg-[#14120e] border border-[#23211d] rounded-2xl px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="text-xs text-[#888]">{label}</span>
        <Icon size={16} className={color} />
      </div>
      <div className={`text-2xl font-bold mt-1 ${color}`}>{value}</div>
    </div>
  );
}
