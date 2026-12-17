import { useEffect, useMemo, useState } from 'react';
import { Search, Save, X, Plus, Trash2, RefreshCw, ArrowUp, ArrowDown } from 'lucide-react';
import { workCategoryService } from '../services/workCategoryService';
import { toast, confirmDialog } from '../components/ToastHost';
import HspkMasterTab from './HspkMasterTab';
import { useAccess } from '../contexts/AccessContext';
import '../styles/HspkEditorPage.css';

const GROUPS = [
  ['UPAH', 'Tenaga Kerja'],
  ['BAHAN', 'Bahan'],
  ['ALAT', 'Alat'],
];

/**
 * Koefisien boleh diketik dengan koma (numpad Indonesia) maupun titik.
 * Sebelumnya `Number("0,5")` = NaN -> nilai jadi 0, jadi ketikan koma
 * "hilang" dan berbeda dari kolom harga. Sekarang koma dianggap desimal.
 */
function parseCoefficient(raw) {
  const text = String(raw ?? '').replace(/\s/g, '').replace(/,/g, '.');
  if (!text) return 0;
  const value = Number(text);
  return Number.isFinite(value) ? value : 0;
}

/** Teks yang boleh diketik di kolom koefisien: angka, koma, titik. */
function sanitizeCoefficientText(raw) {
  // Koma langsung diubah jadi titik supaya tampilan konsisten "0.5",
  // bukan "0,5" — ketikan numpad Indonesia tetap diterima.
  return String(raw ?? '').replace(/[^\d.,]/g, '').replace(/,/g, '.');
}

function coefficientText(item) {
  if (item.coefficientText !== undefined && item.coefficientText !== null) return item.coefficientText;
  const value = Number(item.coefficient || 0);
  return Number.isFinite(value) ? String(value) : '';
}

const currentRole = () => {
  try {
    const raw = localStorage.getItem('user');
    return raw ? (JSON.parse(raw)?.role || JSON.parse(raw)?.user?.role || '') : '';
  } catch { return ''; }
};

function HspkEditorPage() {
  const role = currentRole();
  const { can } = useAccess();
  // Hapus HSPK hanya untuk OWNER/ADMIN (sama seperti hapus master).
  const canDelete = ['OWNER', 'ADMIN'].includes(role);
  // Tambah/ubah HSPK ikut Pengaturan > Akses (modul HSPK / AHSP, level Kelola).
  const canManage = can('hspk_editor', 'MANAGE');
  const [selectedJobs, setSelectedJobs] = useState([]);
  const [pageTab, setPageTab] = useState('hspk');
  const [categories, setCategories] = useState([]);
  const [categoryId, setCategoryId] = useState('');
  const [period, setPeriod] = useState('');
  const [search, setSearch] = useState('');
  const [jobs, setJobs] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, pageSize: 30 });
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [masterType, setMasterType] = useState('');
  const [masterQuery, setMasterQuery] = useState('');
  const [masterPage, setMasterPage] = useState(1);
  const [masterPagination, setMasterPagination] = useState({ total: 0, pageSize: 50 });
  // Kategori tujuan saat MEMINDAHKAN item HSPK ke kategori lain (edit mode).
  const [moveCategoryId, setMoveCategoryId] = useState('');
  const [master, setMaster] = useState([]);
  const [codeCategories, setCodeCategories] = useState([]);
  const [codeOptions, setCodeOptions] = useState([]);
  const [codePrefix, setCodePrefix] = useState('');
  const [createMode, setCreateMode] = useState(false);

  const selectedCategory = useMemo(() => categories.find((item) => item.id === categoryId), [categories, categoryId]);

  const loadCategories = async () => {
    const rows = await workCategoryService.getAll();
    setCategories((rows || []).filter((item) => item.isActive));
    if (!categoryId && rows?.[0]?.id) setCategoryId(rows[0].id);
  };

  const loadJobs = async (pageNum = pagination.page) => {
    setLoading(true);
    try {
      const response = await workCategoryService.searchJobs({
        workCategoryId: categoryId || undefined,
        period: period || undefined,
        q: search || undefined,
        page: pageNum,
        pageSize: 30,
      });
      const rows = response?.data && Array.isArray(response.data) ? response.data.slice(0, 30) : (Array.isArray(response) ? response.slice(0, 30) : []);
      setJobs(rows);
      if (response?.pagination) setPagination(response.pagination);
      if (selectedId && !rows.some((row) => row.id === selectedId)) {
        setSelectedId('');
        setDetail(null);
      }
    } catch (error) {
      toast.error(error.message || 'Gagal memuat item HSPK.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadCategories().catch((error) => toast.error(error.message)); }, []);
  useEffect(() => { if (categoryId) { setPagination((current) => ({ ...current, page: 1 })); loadJobs(1); } }, [categoryId, period]);
  useEffect(() => {
    const timer = setTimeout(() => { if (categoryId) { setPagination((current) => ({ ...current, page: 1 })); loadJobs(1); } }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const openJob = async (id) => {
    // Buka item lama = keluar dari mode buat. Tanpa ini, tombol "Simpan
    // perubahan" pada item lama masih memakai jalur create dan membuat
    // HSPK baru (dobel) alih-alih memperbarui.
    setCreateMode(false);
    setCodeOptions([]);
    setCodePrefix('');
    setCodeCategories([]);
    setSelectedId(id);
    setLoadingDetail(true);
    try {
      const response = await workCategoryService.getJob(id);
      const result = {
        ...response.jobType,
        components: GROUPS.flatMap(([section]) => (response.breakdown?.[section] || []).map((item) => ({
          priceItemId: item.priceItemId,
          section,
          name: item.name,
          unit: item.unit,
          coefficient: Number(item.coefficient),
          unitPrice: item.unitPrice ?? item.priceItem?.price,
        }))),
      };
      setDetail(result);
      // "Pindah ke kategori" harus menampilkan kategori item saat ini, bukan
      // memaksa pilih ulang dari kosong.
      setMoveCategoryId(result.workCategoryId || '');

      // Info kode AHSP untuk item lama: kelompok + contoh item dalam kelompok
      // yang sama, supaya kolom kode sama informatifnya dengan mode tambah.
      try {
        const options = await workCategoryService.getCodeOptions({
          workCategoryId: result.workCategoryId || categoryId,
          period: result.period,
          category: result.category || undefined,
        });
        const list = options?.options || [];
        setCodeOptions(list);
        const prefix = String(result.reference || '').split('.').slice(0, 3).join('.');
        const match = list.find((option) => option.prefix === prefix) || null;
        setCodePrefix(match?.prefix || '');
        setDetail((current) => (current && current.id === result.id
          ? { ...current, groupTitle: match?.title || result.category || '', sampleItems: match?.sampleItems || [] }
          : current));
      } catch {
        // Info kelompok opsional: kegagalan di sini tidak boleh menghalangi edit.
      }
    } catch (error) {
      toast.error(error.message || 'Gagal memuat detail HSPK.');
    } finally {
      setLoadingDetail(false);
    }
  };

  const searchMaster = async (query, pageNum = 1, typeOverride = null) => {
    try {
      const activeType = typeOverride !== null ? typeOverride : masterType;
      const activePeriod = detail?.period || Number(period) || new Date().getFullYear();
      const term = String(query || '').trim().toLowerCase();
      const response = await workCategoryService.searchPriceItems({
        period: activePeriod,
        workCategoryId: categoryId,
        q: term || undefined,
        type: activeType || undefined,
        page: pageNum,
        pageSize: 50,
      });
      let list = [];
      let total = 0;
      if (response && response.data && Array.isArray(response.data)) {
        list = response.data;
        total = response.pagination?.total || 0;
      } else if (Array.isArray(response)) {
        list = response;
        total = response.length;
      }
      setMaster(list);
      setMasterPagination({ total, page: pageNum, pageSize: 50 });
    } catch (error) { toast.error(error.message || 'Gagal mencari master komponen.'); }
  };

  const updateComponent = (index, field, value) => {
    setDetail((current) => ({ ...current, components: current.components.map((item, idx) => idx === index ? {
      ...item,
      [field]: field === 'unitPrice'
        // Harga: input berformat titik ribuan — buang pemisah sebelum disimpan.
        ? Number(String(value).replace(/\D/g, '') || 0)
        : field === 'coefficient'
          // Simpan teks asli (biar "0," tidak langsung jadi 0) + nilai numeriknya.
          ? parseCoefficient(value)
          : value,
      ...(field === 'coefficient' ? { coefficientText: sanitizeCoefficientText(value) } : {}),
    } : item) }));
  };

  /**
   * Geser satu komponen ke atas/bawah DI DALAM section-nya sendiri
   * (Tenaga Kerja / Bahan / Alat punya urutan terpisah).
   */
  const moveComponent = (index, direction) => {
    setDetail((current) => {
      const section = current.components[index]?.section;
      if (!section) return current;
      const siblings = current.components
        .map((item, idx) => ({ item, idx }))
        .filter((entry) => entry.item.section === section);
      const pos = siblings.findIndex((entry) => entry.idx === index);
      const target = pos + direction;
      if (pos < 0 || target < 0 || target >= siblings.length) return current;
      const next = [...current.components];
      const a = siblings[pos].idx;
      const b = siblings[target].idx;
      [next[a], next[b]] = [next[b], next[a]];
      return { ...current, components: next };
    });
  };

  const addFromMaster = (item) => {
    const section = masterType || item.type;
    const initialPrice = item.price != null ? Number(item.price) : 0;
    setDetail((current) => ({
      ...current,
      components: [
        ...current.components,
        { priceItemId: item.id, section, name: item.name, unit: item.unit, coefficient: 0, unitPrice: initialPrice },
      ],
    }));
    setMaster([]);
    setMasterQuery('');
  };

  const applyCodeOptions = (response) => {
    setCodeCategories(response?.categories || []);
    const options = response?.options || [];
    setCodeOptions(options);
    const first = options[0];
    setCodePrefix(first?.prefix || '');
    setDetail((current) => ({
      ...current,
      reference: first?.next || '',
      groupTitle: first?.title || '',
      sampleItems: first?.sampleItems || [],
    }));
  };

  const openCreate = async () => {
    const nextPeriod = Number(period) || new Date().getFullYear();
    setCreateMode(true);
    setSelectedId('');
    setMasterType('');
    setMaster([]);
    setCodeOptions([]);
    setCodePrefix('');
    setDetail({ id: null, name: '', paymentUnit: '', category: '', reference: '', period: nextPeriod, grade: 'A', components: [] });
    try {
      const response = await workCategoryService.getCodeOptions({ workCategoryId: categoryId, period: nextPeriod });
      setCodeCategories(response.categories || []);
      const firstCategory = response.categories?.[0] || '';
      if (firstCategory) {
        const scoped = await workCategoryService.getCodeOptions({ workCategoryId: categoryId, period: nextPeriod, category: firstCategory });
        setDetail((current) => ({ ...current, category: firstCategory }));
        applyCodeOptions(scoped);
      }
    } catch (error) {
      toast.error(error.message || 'Gagal memuat struktur kode AHSP.');
    }
  };

  const handleCategoryChange = async (categoryValue) => {
    const nextPeriod = Number(detail?.period) || new Date().getFullYear();
    setDetail((current) => ({ ...current, category: categoryValue, reference: '' }));
    setCodeOptions([]);
    setCodePrefix('');
    if (!categoryValue) return;
    try {
      const response = await workCategoryService.getCodeOptions({ workCategoryId: categoryId, period: nextPeriod, category: categoryValue });
      applyCodeOptions(response);
    } catch (error) {
      toast.error(error.message || 'Gagal memuat urutan kode AHSP.');
    }
  };

  const handlePrefixChange = (prefixValue) => {
    const selected = codeOptions.find((option) => option.prefix === prefixValue);
    setCodePrefix(prefixValue);
    setDetail((current) => ({
      ...current,
      reference: selected?.next || '',
      groupTitle: selected?.title || '',
      sampleItems: selected?.sampleItems || [],
    }));
  };

  const toggleJobSelect = (id) => {
    setSelectedJobs((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const toggleSelectAllJobs = () => {
    setSelectedJobs((current) => (current.length === jobs.length ? [] : jobs.map((job) => job.id)));
  };

  const deleteJob = async (job) => {
    if (!(await confirmDialog(`Hapus permanen item HSPK "${job.name}"?

Item yang masih terikat ke BV/RAB akan ditolak.`))) return;
    try {
      const res = await workCategoryService.removeJob(job.id);
      toast.success(res?.message || 'Item HSPK dihapus.');
      setSelectedJobs((current) => current.filter((id) => id !== job.id));
      if (selectedId === job.id) { setSelectedId(''); setDetail(null); }
      await loadJobs();
    } catch (error) {
      toast.error(error.message || 'Gagal menghapus item HSPK.');
    }
  };

  const deleteSelectedJobs = async () => {
    if (selectedJobs.length === 0) return;
    if (!(await confirmDialog(`Hapus permanen ${selectedJobs.length} item HSPK terpilih?

Item yang masih terikat ke BV/RAB akan dilewati.`))) return;
    try {
      const res = await workCategoryService.removeJobBulk(selectedJobs);
      const skipped = res?.data?.skipped?.length || 0;
      toast.success(res?.message || 'Item HSPK dihapus.');
      if (skipped > 0) {
        toast(`Dilewati: ${res.data.skipped.map((row) => row.name).slice(0, 5).join(', ')}${skipped > 5 ? ', ...' : ''}`, { icon: '⚠️' });
      }
      if (selectedJobs.includes(selectedId)) { setSelectedId(''); setDetail(null); }
      setSelectedJobs([]);
      await loadJobs();
    } catch (error) {
      toast.error(error.message || 'Gagal menghapus item HSPK terpilih.');
    }
  };

  const save = async () => {
    if (!detail?.name?.trim() || !detail?.paymentUnit?.trim()) return toast.error('Nama pekerjaan dan satuan wajib diisi.');
    if (detail.components.some((item) => !item.priceItemId || !['BAHAN', 'UPAH', 'ALAT'].includes(item.section) || Number(item.coefficient) < 0)) return toast.error('Komponen atau koefisien belum valid.');
    setSaving(true);
    try {
      const payload = {
        name: detail.name.trim(),
        paymentUnit: detail.paymentUnit.trim(),
        category: detail.category,
        reference: detail.reference,
        period: Number(detail.period),
        grade: detail.grade || null,
        // Edit mode: kategori bisa DIPINDAHKAN lewat dropdown "Pindah ke
        // kategori" — default tetap kategori item saat ini (HSPK global:
        // penempatan kategori hanya label, bukan pembatas pemakaian).
        workCategoryId: (moveCategoryId || detail.workCategoryId || categoryId) || null,
        components: (() => {
          // Urutan disimpan per section: UPAH/BAHAN/ALAT punya penomoran sendiri.
          const counters = { UPAH: 0, BAHAN: 0, ALAT: 0 };
          return detail.components.map(({ priceItemId, section, coefficient, unitPrice }) => {
            const order = counters[section] ?? 0;
            counters[section] = order + 1;
            return {
              priceItemId,
              section,
              coefficient: Number(coefficient),
              order,
              unitPrice: unitPrice != null ? Number(unitPrice) : undefined,
            };
          });
        })(),
      };
      // Hanya buat baru kalau memang belum punya id. Item lama selalu update.
      const isCreating = createMode && !detail?.id;
      if (isCreating) {
        await workCategoryService.createJob({ ...payload, grade: detail.grade || null, workCategoryId: categoryId });
        toast.success('Item HSPK berhasil ditambahkan.');
        setCreateMode(false);
        await loadJobs();
      } else {
        await workCategoryService.updateJob(detail.id, payload);
        toast.success('Perubahan HSPK disimpan.');
        await loadJobs();
        await openJob(detail.id);
      }
    } catch (error) {
      toast.error(error.message || 'Gagal menyimpan perubahan HSPK.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="hspk-editor-page">
    <div className="hspk-editor-head"><div><div className="hspk-editor-crumb">HSPK / AHSP / Editor</div><h1>Monitoring HSPK</h1><p>Kelola item pekerjaan dan komponen hasil import Excel.</p></div>
      <div style={{ display: 'flex', gap: 8 }}>
              {pageTab === 'hspk' && canManage && (<button type="button" className="hspk-add hspk-add-head" onClick={openCreate}><Plus size={14} /> Tambah HSPK</button>)}
              <button className={pageTab === 'hspk' ? 'hspk-primary' : 'hspk-secondary'} onClick={() => setPageTab('hspk')} type="button">Editor HSPK</button>
                <button className={pageTab === 'master' ? 'hspk-primary' : 'hspk-secondary'} onClick={() => setPageTab('master')} type="button">Bahan, Alat dan Jasa</button>
      </div>
    </div>
    {pageTab === 'master' ? <HspkMasterTab /> : (
    <>
    <div className="hspk-toolbar"><select value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setSelectedId(''); setDetail(null); }}><option value="">Pilih sheet/kategori</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}</select><input value={period} onChange={(event) => setPeriod(event.target.value)} placeholder="Periode, contoh 2026"/><label className="hspk-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari kode atau nama pekerjaan..."/></label></div>
    <div className="hspk-editor-layout"><section className="hspk-job-panel"><div className="hspk-panel-title"><strong>{selectedCategory?.name || 'Pilih kategori'}</strong><span>{pagination.total} item</span>{canDelete && jobs.length > 0 && (<label className="hspk-select-all" title="Pilih semua item di halaman ini"><input type="checkbox" checked={selectedJobs.length > 0 && selectedJobs.length === jobs.length} onChange={toggleSelectAllJobs} /> Pilih semua</label>)}{canDelete && selectedJobs.length > 0 && (<button type="button" className="hspk-bulk-del" onClick={deleteSelectedJobs}><Trash2 size={14} /> Hapus terpilih ({selectedJobs.length})</button>)}</div>{loading ? <div className="hspk-empty">Memuat item...</div> : jobs.length === 0 ? <div className="hspk-empty">Belum ada item pada filter ini.</div> : <>{jobs.map((job) => (<div className="hspk-job-rowwrap" key={job.id}>{canDelete && (<input type="checkbox" className="hspk-row-check" checked={selectedJobs.includes(job.id)} onChange={() => toggleJobSelect(job.id)} title="Pilih untuk dihapus" />)}<button className={`hspk-job-row ${selectedId === job.id ? 'selected' : ''}`} onClick={() => openJob(job.id)}><span className="hspk-code">{job.reference || '-'}</span><span><b>{job.name}</b><small>{job.paymentUnit} · {job.grade || 'Tanpa grade'}</small></span><span>{job.needsReview ? 'Perlu diperiksa' : 'Komponen tersedia'}</span></button>{canDelete && (<button type="button" className="hspk-row-del" title="Hapus item HSPK" onClick={(event) => { event.stopPropagation(); deleteJob(job); }}><Trash2 size={14} /></button>)}</div>))}<div className="hspk-pagination"><button disabled={pagination.page <= 1} onClick={() => loadJobs(pagination.page - 1)}>Sebelumnya</button><span>Halaman {pagination.page} dari {Math.max(Math.ceil(pagination.total / pagination.pageSize), 1)}</span><button disabled={pagination.page >= Math.ceil(pagination.total / pagination.pageSize)} onClick={() => loadJobs(pagination.page + 1)}>Berikutnya</button></div></>}</section><aside className="hspk-detail-panel">
        {!detail ? (
          <div className="hspk-empty">
            {loadingDetail ? "Memuat detail..." : "Pilih item untuk melihat rincian."}
          </div>
        ) : (
          <div>
            <div className="hspk-detail-head">
              <div>
                <b>{createMode ? 'HSPK Baru' : 'Edit rincian HSPK'}</b>
                <small>{createMode ? (detail.reference ? `Kode otomatis: ${detail.reference}` : 'Kode dibuat otomatis') : `${detail.reference || detail.id} · ${detail.period}`}</small>
              </div>
              <button
                type="button"
                title={createMode ? 'Batalkan pembuatan HSPK' : 'Tutup rincian'}
                onClick={() => {
                  if (createMode) { setCreateMode(false); setCodeOptions([]); setCodePrefix(''); setCodeCategories([]); }
                  setDetail(null);
                }}
              >
                <X size={16}/>
              </button>
            </div>

            <div className="hspk-form-grid">
              <label>
                Kelompok AHSP
                {createMode ? (
                  <select
                    value={detail.category || ""}
                    onChange={(event) => handleCategoryChange(event.target.value)}
                  >
                    <option value="">Pilih kelompok AHSP</option>
                    {codeCategories.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                ) : (
                  <input value={detail.category || ""} readOnly />
                )}
                <small>Kelompok pekerjaan pada struktur AHSP (mis. Angkut Material).</small>
              </label>
              {!createMode && (
                <label>
                  Sheet kategori
                  <select
                    value={moveCategoryId || detail.workCategoryId || ''}
                    onChange={(event) => setMoveCategoryId(event.target.value)}
                  >
                    {!detail.workCategoryId && <option value="">— belum ada kategori —</option>}
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
                    ))}
                  </select>
                  <small>Terisi kategori item ini. Ganti pilihan hanya bila item mau dipindah ke sheet lain; HSPK tetap bisa dipakai semua kategori.</small>
                </label>
              )}
              {createMode && <label className="hspk-code-group-field">
                Jenis pekerjaan
                <select
                  value={codePrefix}
                  onChange={(event) => handlePrefixChange(event.target.value)}
                >
                  <option value="">Pilih jenis pekerjaan</option>
                  {codeOptions.map((option) => (
                    <option key={option.prefix} value={option.prefix}>
                      {option.title} · {option.count} item
                    </option>
                  ))}
                </select>
                <small>Pilih jenis pekerjaan; kode AHSP dibuat otomatis dan masih bisa diubah.</small>
              </label>}
            </div>

            {(createMode ? Boolean(codePrefix) : true) && (
              <div className="hspk-code-preview">
                <div>
                  <b>{detail.groupTitle || detail.category || 'Kelompok AHSP'}</b>
                  <small>{createMode ? 'Kode diisi otomatis, bisa diubah manual' : 'Kode AHSP item ini — bisa diubah manual'}</small>
                </div>
                <input
                  className="hspk-code-input"
                  value={detail.reference || ''}
                  onChange={(event) => setDetail((current) => ({ ...current, reference: event.target.value }))}
                  placeholder="1.1.1.7"
                  title="Kode AHSP — bisa diubah manual"
                />
              </div>
            )}

            {detail.sampleItems?.length > 0 && (
              <div className="hspk-code-examples">
                <b>Contoh item dalam kelompok ini</b>
                {detail.sampleItems.map((item) => <span key={item.ref}><em>{item.ref}</em> {item.name}</span>)}
              </div>
            )}

            <label>
              Nama pekerjaan
              <input
                value={detail.name || ""}
                onChange={(event) => setDetail({ ...detail, name: event.target.value })}
              />
            </label>
            <label>
              Satuan
              <input
                value={detail.paymentUnit || ""}
                onChange={(event) => setDetail({ ...detail, paymentUnit: event.target.value })}
              />
            </label>
            <label>
              Grade
              <select
                value={detail.grade || ""}
                onChange={(event) => setDetail({ ...detail, grade: event.target.value })}
              >
                <option value="">Tanpa grade</option>
                <option value="A">A</option>
                <option value="B">B</option>
                <option value="C">C</option>
              </select>
              <small>Grade dipakai filter pencarian HSPK di RAB. Master tanpa grade tetap ikut tampil.</small>
            </label>

            {GROUPS.map(([section, label]) => {
              const rows = detail.components
                .map((item, index) => ({ item, index }))
                .filter((entry) => entry.item.section === section);
              const sectionTotal = rows.reduce(
                (sum, entry) => sum + Number(entry.item.coefficient || 0) * Number(entry.item.unitPrice || 0),
                0,
              );
              return (
                <div className="hspk-component-group" key={section}>
                  <div className="hspk-component-group-head">
                    <b>{label}</b>
                    <span className="hspk-component-group-count">
                      {rows.length} item · Rp {Math.round(sectionTotal).toLocaleString('id-ID')}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMasterType(section);
                        setMasterQuery('');
                        setMasterPage(1);
                        searchMaster('', 1, section);
                      }}
                    >
                      <Plus size={14}/> Dari master
                    </button>
                  </div>
                  <div className="hspk-comp-tablewrap">
                    <table className="hspk-comp-table">
                      <thead>
                        <tr>
                          <th className="col-no">No</th>
                          <th className="col-name">Uraian</th>
                          <th className="col-unit">Satuan</th>
                          <th className="col-coef">Koef.</th>
                          <th className="col-price">Harga Satuan (Rp)</th>
                          <th className="col-sub">Subtotal (Rp)</th>
                          <th className="col-move">Urutan</th>
                          <th className="col-del" />
                        </tr>
                      </thead>
                      <tbody>
                        {rows.length === 0 && (
                          <tr>
                            <td colSpan={8} className="hspk-comp-empty">
                              Belum ada {label.toLowerCase()}. Klik “Dari master”.
                            </td>
                          </tr>
                        )}
                        {rows.map(({ item, index }, pos) => (
                          <tr key={`${section}-${item.priceItemId}-${index}`}>
                            <td className="col-no">{pos + 1}</td>
                            <td className="col-name" title={item.name}>{item.name}</td>
                            <td className="col-unit">{item.unit}</td>
                            <td className="col-coef">
                              <input
                                type="text"
                                inputMode="decimal"
                                className="hspk-coef-input"
                                value={coefficientText(item)}
                                title="Koefisien (boleh pakai koma atau titik)"
                                placeholder="0,0000"
                                onChange={(event) => updateComponent(index, "coefficient", event.target.value)}
                              />
                            </td>
                            <td className="col-price">
                              <input
                                type="text"
                                inputMode="numeric"
                                className="hspk-price-input"
                                value={item.unitPrice != null && item.unitPrice !== '' ? Number(item.unitPrice).toLocaleString('id-ID') : ''}
                                title="Harga Satuan AHSP (Rp)"
                                placeholder="Harga AHSP"
                                onChange={(event) => updateComponent(index, "unitPrice", event.target.value)}
                              />
                            </td>
                            <td className="col-sub">
                              Rp {Math.round(Number(item.coefficient || 0) * Number(item.unitPrice || 0)).toLocaleString('id-ID')}
                            </td>
                            <td className="col-move">
                              <div className="hspk-move-btns">
                                <button
                                  type="button"
                                  title="Naikkan urutan"
                                  disabled={pos === 0}
                                  onClick={() => moveComponent(index, -1)}
                                >
                                  <ArrowUp size={13} />
                                </button>
                                <button
                                  type="button"
                                  title="Turunkan urutan"
                                  disabled={pos === rows.length - 1}
                                  onClick={() => moveComponent(index, 1)}
                                >
                                  <ArrowDown size={13} />
                                </button>
                              </div>
                            </td>
                            <td className="col-del">
                              <button
                                type="button"
                                className="hspk-comp-del"
                                title="Hapus komponen"
                                onClick={() =>
                                  setDetail({
                                    ...detail,
                                    components: detail.components.filter((_, idx) => idx !== index),
                                  })
                                }
                              >
                                <Trash2 size={14}/>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}

        {masterType && (
              <div className="hspk-master-search">
                <div className="hspk-master-search-title">Master {masterType === 'UPAH' ? 'Tenaga Kerja' : masterType === 'BAHAN' ? 'Bahan' : 'Alat'}</div>
                <div className="hspk-master-search-bar">
                  <Search size={14} />
                  <input
                    value={masterQuery}
                    onChange={(event) => {
                      setMasterQuery(event.target.value);
                      searchMaster(event.target.value, 1);
                    }}
                    placeholder={`Cari ${masterType === "UPAH" ? "tenaga kerja" : masterType === "BAHAN" ? "bahan" : "alat"}...`}
                  />
                  <button type="button" onClick={() => setMasterType("")}><X size={14}/></button>
                </div>
                {master.length > 0 && (
                  <div className="hspk-master-results">
                    {master.map((item) => (
                      <button type="button" key={item.id} onClick={() => addFromMaster(item)}>
                        {item.name}
                        <small>{item.type} · {item.unit} · Rp {Number(item.price).toLocaleString("id-ID")}</small>
                      </button>
                    ))}
                  </div>
                )}
                <div className="hspk-master-pagination">
                  <button
                    type="button"
                    disabled={masterPagination.page <= 1}
                    onClick={() => searchMaster(masterQuery, (masterPagination.page || 1) - 1)}
                  >
                    Sebelumnya
                  </button>
                  <span>
                    Hal {masterPagination.page || 1} / {Math.max(Math.ceil((masterPagination.total || 0) / (masterPagination.pageSize || 50)), 1)} ({masterPagination.total || 0} item)
                  </span>
                  <button
                    type="button"
                    disabled={(masterPagination.page || 1) >= Math.ceil((masterPagination.total || 0) / (masterPagination.pageSize || 50))}
                    onClick={() => searchMaster(masterQuery, (masterPagination.page || 1) + 1)}
                  >
                    Berikutnya
                  </button>
                </div>
              </div>
            )}

            {/* Nilai total rincian: jumlah seluruh subtotal komponen. Angka ini
                adalah harga satuan pekerjaan (per satuan pembayaran). */}
            {(() => {
              const totals = GROUPS.map(([section, label]) => ({
                section,
                label,
                value: detail.components
                  .filter((item) => item.section === section)
                  .reduce((sum, item) => sum + Number(item.coefficient || 0) * Number(item.unitPrice || 0), 0),
              }));
              const grandTotal = totals.reduce((sum, row) => sum + row.value, 0);
              return (
                <div className="hspk-total-box">
                  <div className="hspk-total-breakdown">
                    {totals.map((row) => (
                      <span key={row.section}>
                        {row.label}: <b>Rp {Math.round(row.value).toLocaleString('id-ID')}</b>
                      </span>
                    ))}
                  </div>
                  <div className="hspk-total-main">
                    <span>Total harga satuan{detail.paymentUnit ? ` per ${detail.paymentUnit}` : ''}</span>
                    <strong>Rp {Math.round(grandTotal).toLocaleString('id-ID')}</strong>
                  </div>
                </div>
              );
            })()}

            <button type="button" className="hspk-save" disabled={saving} onClick={save}>
              <Save size={15}/> {saving ? "Menyimpan..." : (createMode ? "Simpan HSPK baru" : "Simpan perubahan")}
            </button>
          </div>
        )}
      </aside>
    </div>
    </>
    )}
  </div>
);
}

export default HspkEditorPage;
