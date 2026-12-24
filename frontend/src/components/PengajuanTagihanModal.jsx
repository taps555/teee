import { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Save,
  Upload,
  Trash2,
  FileText,
  Image as ImageIcon,
  Tag,
  Briefcase,
  Plus,
  Lock,
  Loader2,
  Eye,
} from 'lucide-react';
import { toast } from './ToastHost';
import { compressImage } from '../utils/imageCompression';
import { fileUrl } from '../services/api';

const MAX_GAMBAR = 15;
const MAX_INVOICE_MB = 10;
const LAIN_LAIN_VALUE = '__LAIN_LAIN__';
const MAX_PROJECT_NAMA = 100;

const toDigits = (v) => String(v ?? '').replace(/[^0-9]/g, '');
const formatDigitInput = (v) => {
  const digits = toDigits(v);
  return digits ? Number(digits).toLocaleString('id-ID') : '';
};

const parseBuktiGambar = (value) => {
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

export default function PengajuanTagihanModal({
  isOpen,
  onClose,
  onSave,
  initialData = null,
  projects = [],
  labels = [],
  onLabelCreated,
  onLabelDeleted,
}) {
  const isEdit = Boolean(initialData?.id);

  const [projectId, setProjectId] = useState('');
  const [projectInput, setProjectInput] = useState('');
  const [projectQuery, setProjectQuery] = useState('');
  const [projectDropdownOpen, setProjectDropdownOpen] = useState(false);
  const [projectNamaManual, setProjectNamaManual] = useState('');
  const [namaPengajuan, setNamaPengajuan] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [labelQuery, setLabelQuery] = useState('');
  const [selectedLabelId, setSelectedLabelId] = useState('');
  const [labelDropdownOpen, setLabelDropdownOpen] = useState(false);
  const [nominalDigits, setNominalDigits] = useState('');
  const [keterangan, setKeterangan] = useState('');

  // Bukti invoice
  const [existingInvoiceUrl, setExistingInvoiceUrl] = useState('');
  const [newInvoiceFile, setNewInvoiceFile] = useState(null);

  // Bukti gambar
  const [existingImages, setExistingImages] = useState([]);
  const [newImages, setNewImages] = useState([]); // { file, previewUrl }

  const [submitting, setSubmitting] = useState(false);
  const [compressing, setCompressing] = useState(false);

  const projectRef = useRef(null);
  const labelRef = useRef(null);
  const invoiceInputRef = useRef(null);
  const imageInputRef = useRef(null);

  // Reset form setiap modal dibuka
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!isOpen) return;
    if (initialData) {
      if (initialData.projectId) {
        setProjectId(initialData.projectId);
        setProjectInput(initialData.project?.name || '');
        setProjectNamaManual('');
      } else if (initialData.projectNamaManual) {
        setProjectId(LAIN_LAIN_VALUE);
        setProjectInput('Project Lain-Lain');
        setProjectNamaManual(initialData.projectNamaManual);
      } else {
        setProjectId('');
        setProjectInput('');
        setProjectNamaManual('');
      }
      setNamaPengajuan(initialData.namaPengajuan || '');
      setLabelInput(initialData.labelNama || initialData.labelTagihan?.nama || '');
      setLabelQuery('');
      setSelectedLabelId(initialData.labelTagihanId || initialData.labelTagihan?.id || '');
      setNominalDigits(toDigits(initialData.jumlahTagihan || initialData.nominal || 0));
      setKeterangan(initialData.keterangan || '');
      setExistingInvoiceUrl(initialData.buktiInvoiceUrl || '');
      setExistingImages(parseBuktiGambar(initialData.buktiGambar));
    } else {
      setProjectId('');
      setProjectInput('');
      setProjectNamaManual('');
      setNamaPengajuan('');
      setLabelInput('');
      setLabelQuery('');
      setSelectedLabelId('');
      setNominalDigits('');
      setKeterangan('');
      setExistingInvoiceUrl('');
      setExistingImages([]);
    }
    setNewInvoiceFile(null);
    setNewImages([]);
    setProjectQuery('');
    setProjectDropdownOpen(false);
    setLabelDropdownOpen(false);
    setSubmitting(false);
    setCompressing(false);
  }, [isOpen, initialData]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Bersihkan object URL preview gambar baru
  useEffect(() => {
    return () => {
      newImages.forEach((img) => {
        if (img.previewUrl) URL.revokeObjectURL(img.previewUrl);
      });
    };
  }, [newImages]);

  // Tutup dropdown saat klik di luar
  useEffect(() => {
    const onDocClick = (e) => {
      if (labelRef.current && !labelRef.current.contains(e.target)) {
        setLabelDropdownOpen(false);
        setLabelQuery('');
      }
      if (projectRef.current && !projectRef.current.contains(e.target)) {
        setProjectDropdownOpen(false);
        setProjectQuery('');
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const filteredProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => String(p.name || '').toLowerCase().includes(q));
  }, [projects, projectQuery]);

  const showLainLainOption = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    return !q || 'project lain-lain'.includes(q);
  }, [projectQuery]);

  const selectedProjectName = useMemo(() => {
    if (projectId === LAIN_LAIN_VALUE) return 'Project Lain-Lain';
    if (!projectId) return projectInput;
    return projects.find((p) => p.id === projectId)?.name || projectInput;
  }, [projectId, projectInput, projects]);

  const filteredLabels = useMemo(() => {
    const q = labelQuery.trim().toLowerCase();
    if (!q) return labels;
    return labels.filter((l) => String(l.nama || '').toLowerCase().includes(q));
  }, [labels, labelQuery]);

  const exactLabel = useMemo(() => {
    const q = labelInput.trim().toLowerCase();
    if (!q) return null;
    return labels.find((l) => String(l.nama || '').toLowerCase() === q) || null;
  }, [labels, labelInput]);

  const canAddLabel = Boolean(labelInput.trim()) && !exactLabel;

  const totalImages = existingImages.length + newImages.length;

  const handleSelectProject = (project) => {
    setProjectId(project.id);
    setProjectInput(project.name);
    setProjectNamaManual('');
    setProjectQuery('');
    setProjectDropdownOpen(false);
  };

  const handleSelectLainLain = () => {
    setProjectId(LAIN_LAIN_VALUE);
    setProjectInput('Project Lain-Lain');
    setProjectQuery('');
    setProjectDropdownOpen(false);
  };

  const handleProjectInputChange = (value) => {
    setProjectInput(value);
    setProjectQuery(value);
    setProjectDropdownOpen(true);
    const q = value.trim().toLowerCase();
    if (q === 'project lain-lain') {
      setProjectId(LAIN_LAIN_VALUE);
      return;
    }
    const exact = projects.find((p) => String(p.name || '').trim().toLowerCase() === q);
    if (exact) {
      setProjectId(exact.id);
      setProjectNamaManual('');
    } else {
      setProjectId('');
    }
  };

  const handleClearProject = () => {
    setProjectId('');
    setProjectInput('');
    setProjectQuery('');
    setProjectNamaManual('');
    setProjectDropdownOpen(true);
  };

  const handleSelectLabel = (label) => {
    setSelectedLabelId(label.id);
    setLabelInput(label.nama);
    setLabelQuery('');
    setLabelDropdownOpen(false);
  };

  const handleLabelInputChange = (value) => {
    setLabelInput(value);
    setLabelQuery(value);
    setSelectedLabelId('');
    setLabelDropdownOpen(true);
  };

  const handleClearLabel = () => {
    setLabelInput('');
    setLabelQuery('');
    setSelectedLabelId('');
    setLabelDropdownOpen(true);
  };

  const handleAddLabel = async () => {
    const nama = labelInput.trim();
    if (!nama) return;
    try {
      const created = await onLabelCreated?.(nama);
      if (created) {
        setSelectedLabelId(created.id);
        setLabelInput(created.nama);
      }
      setLabelQuery('');
      setLabelDropdownOpen(false);
      toast.success(`Label "${nama}" ditambahkan.`);
    } catch (err) {
      toast.error(err.message || 'Gagal menambahkan label.');
    }
  };

  const handleDeleteLabel = async (label, e) => {
    e?.stopPropagation?.();
    if (!label || label.isDefault) return;
    const ok = window.confirm(`Hapus label "${label.nama}"?`);
    if (!ok) return;
    try {
      await onLabelDeleted?.(label.id);
      if (selectedLabelId === label.id) {
        setSelectedLabelId('');
        setLabelInput('');
        setLabelQuery('');
      }
      toast.success('Label berhasil dihapus.');
    } catch (err) {
      toast.error(err.message || 'Gagal menghapus label.');
    }
  };

  const handleInvoiceFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_INVOICE_MB * 1024 * 1024) {
      toast.error(`Ukuran bukti invoice maksimal ${MAX_INVOICE_MB} MB.`);
      e.target.value = '';
      return;
    }
    setNewInvoiceFile(file);
  };

  const handleImageFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    if (totalImages + files.length > MAX_GAMBAR) {
      toast.error(`Bukti gambar maksimal ${MAX_GAMBAR} file.`);
      return;
    }

    setCompressing(true);
    try {
      const compressed = [];
      for (const file of files) {
        // Kompres gambar memakai util yang sudah ada di frontend
        const out = await compressImage(file);
        compressed.push({
          file: out,
          previewUrl: URL.createObjectURL(out),
        });
      }
      setNewImages((prev) => [...prev, ...compressed]);
    } catch (err) {
      toast.error(err.message || 'Gagal mengkompresi gambar.');
    } finally {
      setCompressing(false);
    }
  };

  const removeExistingImage = (url) => {
    setExistingImages((prev) => prev.filter((u) => u !== url));
  };

  const removeNewImage = (index) => {
    setNewImages((prev) => {
      const target = prev[index];
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, i) => i !== index);
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!projectId) return toast.error('Project wajib dipilih.');
    const isLainLain = projectId === LAIN_LAIN_VALUE;
    if (isLainLain && !projectNamaManual.trim()) {
      return toast.error('Nama project lain-lain wajib diisi.');
    }
    if (!namaPengajuan.trim()) return toast.error('Nama pengajuan wajib diisi.');
    if (!selectedLabelId && !labelInput.trim()) return toast.error('Label wajib dipilih.');
    const nominal = Number(toDigits(nominalDigits) || 0);
    if (nominal <= 0) return toast.error('Nominal bayar harus lebih dari 0.');

    const formData = new FormData();
    formData.append('projectId', projectId);
    if (isLainLain) formData.append('projectNamaManual', projectNamaManual.trim());
    formData.append('namaPengajuan', namaPengajuan.trim());
    if (selectedLabelId) formData.append('labelTagihanId', selectedLabelId);
    formData.append('labelNama', labelInput.trim());
    formData.append('nominal', String(nominal));
    formData.append('keterangan', keterangan.trim());
    formData.append('buktiInvoiceUrl', existingInvoiceUrl || '');
    formData.append('buktiGambar', JSON.stringify(existingImages));

    if (newInvoiceFile) {
      formData.append('buktiInvoice', newInvoiceFile, newInvoiceFile.name);
    }
    newImages.forEach((img) => {
      formData.append('buktiGambar', img.file, img.file.name);
    });

    setSubmitting(true);
    try {
      await onSave(formData);
      onClose?.();
    } catch (err) {
      toast.error(err.message || 'Gagal menyimpan pengajuan tagihan.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/70 z-[200] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#14120e] border border-[#2a2a2a] rounded-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#2a2a2a] flex items-center justify-between sticky top-0 bg-[#14120e] z-10">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <FileText size={18} className="text-[#d4af37]" />
            {isEdit ? 'Edit Pengajuan Tagihan' : 'Buat Pengajuan Tagihan'}
          </h3>
          <button type="button" className="text-[#888] hover:text-white" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <form className="px-5 py-4 space-y-3" onSubmit={handleSubmit}>
          <div ref={projectRef} className="relative">
            <label className="text-xs text-[#888]">Project *</label>
            <div className="relative mt-1">
              <Briefcase
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#d4af37]"
              />
              <input
                required
                value={selectedProjectName}
                onChange={(e) => handleProjectInputChange(e.target.value)}
                onFocus={(e) => {
                  e.target.select();
                  setProjectDropdownOpen(true);
                  setProjectQuery('');
                }}
                placeholder="Cari project atau pilih Project Lain-Lain..."
                className="w-full bg-[#1a1814] border border-[#2a2a2a] rounded-xl pl-9 pr-9 py-2"
              />
              {(projectInput || projectId) && (
                <button
                  type="button"
                  onClick={handleClearProject}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666] hover:text-white p-1"
                  title="Hapus pilihan project"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {projectDropdownOpen && (
              <div className="absolute z-30 mt-1 w-full bg-[#1a1814] border border-[#2a2a2a] rounded-xl max-h-56 overflow-y-auto shadow-xl">
                {filteredProjects.length === 0 && !showLainLainOption && (
                  <div className="px-3 py-2 text-xs text-[#777]">Project tidak ditemukan.</div>
                )}
                {filteredProjects.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => handleSelectProject(p)}
                    className={`px-3 py-2 text-sm cursor-pointer hover:bg-white/5 truncate ${
                      projectId === p.id ? 'bg-[#d4af37]/10 text-[#d4af37]' : 'text-[#ddd]'
                    }`}
                  >
                    {p.name}
                  </div>
                ))}
                {showLainLainOption && (
                  <div
                    onClick={handleSelectLainLain}
                    className={`px-3 py-2 text-sm cursor-pointer hover:bg-white/5 border-t border-[#2a2a2a] ${
                      projectId === LAIN_LAIN_VALUE
                        ? 'bg-[#d4af37]/10 text-[#d4af37]'
                        : 'text-[#ddd]'
                    }`}
                  >
                    <div className="font-medium">Project Lain-Lain</div>
                    <div className="text-[10px] text-[#777]">
                      Isi nama project sendiri (di luar daftar)
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {projectId === LAIN_LAIN_VALUE && (
            <div>
              <label className="text-xs text-[#888]">Nama Project Lain-Lain *</label>
              <input
                required
                value={projectNamaManual}
                onChange={(e) => setProjectNamaManual(e.target.value)}
                maxLength={MAX_PROJECT_NAMA}
                placeholder="Contoh: Renovasi Rumah Bapak Andi"
                className="w-full mt-1 bg-[#1a1814] border border-[#2a2a2a] rounded-xl px-3 py-2"
              />
              <p className="text-[10px] text-[#666] mt-1">
                Pengajuan ini tidak terhubung ke project mana pun dan akan tampil sebagai
                &quot;Lain-lain: {projectNamaManual.trim() || '...'}&quot; di halaman Finance.
              </p>
            </div>
          )}

          <div>
            <label className="text-xs text-[#888]">Nama Pengajuan *</label>
            <input
              required
              value={namaPengajuan}
              onChange={(e) => setNamaPengajuan(e.target.value)}
              placeholder="Contoh: Bensin genset minggu 1"
              className="w-full mt-1 bg-[#1a1814] border border-[#2a2a2a] rounded-xl px-3 py-2"
            />
          </div>

          {/* LABEL (single select, bisa tambah baru) */}
          <div ref={labelRef} className="relative">
            <label className="text-xs text-[#888]">Label Khusus *</label>
            <div className="relative mt-1">
              <Tag size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#d4af37]" />
              <input
                value={labelInput}
                onChange={(e) => handleLabelInputChange(e.target.value)}
                onFocus={(e) => {
                  e.target.select();
                  setLabelDropdownOpen(true);
                  setLabelQuery('');
                }}
                placeholder="Cari label atau ketik label baru..."
                className="w-full bg-[#1a1814] border border-[#2a2a2a] rounded-xl pl-9 pr-9 py-2"
              />
              {labelInput && (
                <button
                  type="button"
                  onClick={handleClearLabel}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666] hover:text-white p-1"
                  title="Hapus pilihan label"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {labelDropdownOpen && (
              <div className="absolute z-30 mt-1 w-full bg-[#1a1814] border border-[#2a2a2a] rounded-xl max-h-56 overflow-y-auto shadow-xl">
                {filteredLabels.length === 0 && !canAddLabel && (
                  <div className="px-3 py-2 text-xs text-[#777]">Label tidak ditemukan.</div>
                )}
                {filteredLabels.map((label) => (
                  <div
                    key={label.id}
                    onClick={() => handleSelectLabel(label)}
                    className={`flex items-center justify-between gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-white/5 ${
                      selectedLabelId === label.id ? 'bg-[#d4af37]/10 text-[#d4af37]' : 'text-[#ddd]'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      {label.isDefault && <Lock size={12} className="text-[#666] shrink-0" />}
                      <span className="truncate">{label.nama}</span>
                    </span>
                    {!label.isDefault && (
                      <button
                        type="button"
                        onClick={(e) => handleDeleteLabel(label, e)}
                        className="text-[#666] hover:text-red-400 shrink-0"
                        title="Hapus label custom"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                ))}
                {canAddLabel && (
                  <button
                    type="button"
                    onClick={handleAddLabel}
                    className="w-full flex items-center gap-2 px-3 py-2 text-sm text-[#d4af37] hover:bg-white/5 border-t border-[#2a2a2a]"
                  >
                    <Plus size={14} />
                    Tambah label &quot;{labelInput.trim()}&quot;
                  </button>
                )}
              </div>
            )}
            <p className="text-[10px] text-[#666] mt-1">
              Label default tidak bisa dihapus. Ketik nama baru untuk menambah label sendiri.
            </p>
          </div>

          <div>
            <label className="text-xs text-[#888]">Nominal Bayar *</label>
            <div className="relative mt-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#d4af37] text-sm">Rp</span>
              <input
                required
                inputMode="numeric"
                value={formatDigitInput(nominalDigits)}
                onChange={(e) => setNominalDigits(toDigits(e.target.value))}
                placeholder="0"
                className="w-full bg-[#1a1814] border border-[#2a2a2a] rounded-xl pl-10 pr-3 py-2"
              />
            </div>
            <p className="text-[10px] text-[#666] mt-1">Pemisah ribuan (.) otomatis.</p>
          </div>

          <div>
            <label className="text-xs text-[#888]">Keterangan</label>
            <textarea
              rows={3}
              value={keterangan}
              onChange={(e) => setKeterangan(e.target.value)}
              className="w-full mt-1 bg-[#1a1814] border border-[#2a2a2a] rounded-xl px-3 py-2"
            />
          </div>

          {/* BUKTI INVOICE */}
          <div>
            <label className="text-xs text-[#888]">Bukti Invoice (Opsional)</label>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <input
                ref={invoiceInputRef}
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                className="hidden"
                onChange={handleInvoiceFile}
              />
              <button
                type="button"
                onClick={() => invoiceInputRef.current?.click()}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border border-[#2a2a2a] bg-[#1a1814] text-xs text-[#ddd] hover:border-[#d4af37]/60"
              >
                <Upload size={14} />
                Pilih file (PDF/JPG/PNG, maks 10 MB)
              </button>

              {newInvoiceFile && (
                <span className="flex items-center gap-2 text-xs text-[#d4af37]">
                  {newInvoiceFile.name}
                  <button
                    type="button"
                    onClick={() => setNewInvoiceFile(null)}
                    className="text-[#888] hover:text-red-400"
                  >
                    <X size={14} />
                  </button>
                </span>
              )}

              {!newInvoiceFile && existingInvoiceUrl && (
                <span className="flex items-center gap-2 text-xs text-[#d4af37]">
                  <a
                    href={fileUrl(existingInvoiceUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="underline flex items-center gap-1"
                  >
                    <Eye size={13} /> Bukti invoice tersimpan
                  </a>
                  <button
                    type="button"
                    onClick={() => setExistingInvoiceUrl('')}
                    className="text-[#888] hover:text-red-400"
                    title="Hapus bukti invoice"
                  >
                    <X size={14} />
                  </button>
                </span>
              )}
            </div>
          </div>

          {/* BUKTI GAMBAR */}
          <div>
            <label className="text-xs text-[#888]">
              Bukti Gambar (Opsional) — {totalImages}/{MAX_GAMBAR}
            </label>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleImageFiles}
              />
              <button
                type="button"
                disabled={compressing || totalImages >= MAX_GAMBAR}
                onClick={() => imageInputRef.current?.click()}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border border-[#2a2a2a] bg-[#1a1814] text-xs text-[#ddd] hover:border-[#d4af37]/60 disabled:opacity-40"
              >
                {compressing ? <Loader2 size={14} className="animate-spin" /> : <ImageIcon size={14} />}
                {compressing ? 'Mengkompres...' : 'Tambah gambar'}
              </button>
            </div>

            {(existingImages.length > 0 || newImages.length > 0) && (
              <div className="mt-2 grid grid-cols-3 sm:grid-cols-5 gap-2">
                {existingImages.map((url) => (
                  <div key={url} className="relative group rounded-lg overflow-hidden border border-[#2a2a2a]">
                    <a href={fileUrl(url)} target="_blank" rel="noreferrer">
                      <img src={fileUrl(url)} alt="bukti" className="w-full h-16 object-contain bg-black/40" />
                    </a>
                    <button
                      type="button"
                      onClick={() => removeExistingImage(url)}
                      className="absolute top-1 right-1 bg-black/70 rounded-full p-1 text-red-300 opacity-0 group-hover:opacity-100"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
                {newImages.map((img, idx) => (
                  <div key={img.previewUrl} className="relative group rounded-lg overflow-hidden border border-[#d4af37]/40">
                    <img src={img.previewUrl} alt="bukti baru" className="w-full h-16 object-contain bg-black/40" />
                    <button
                      type="button"
                      onClick={() => removeNewImage(idx)}
                      className="absolute top-1 right-1 bg-black/70 rounded-full p-1 text-red-300 opacity-0 group-hover:opacity-100"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <p className="text-[10px] text-[#666] mt-1">
              Gambar dikompres otomatis sebelum diunggah. Maksimal {MAX_GAMBAR} gambar.
            </p>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-[#2a2a2a]">
            <button type="button" className="w-full sm:w-auto px-4 py-2 text-[#aaa]" onClick={onClose}>
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || compressing}
              className="w-full sm:w-auto px-4 py-2 bg-[#d4af37] text-[#0c0b09] rounded-xl font-semibold disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 size={14} className="inline mr-1 animate-spin" />
              ) : (
                <Save size={14} className="inline mr-1" />
              )}
              {submitting ? 'Mengirim...' : isEdit ? 'Kirim Ulang' : 'Ajukan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
