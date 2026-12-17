import { useCallback, useEffect, useRef, useState } from 'react';
import { Search, Plus, Pencil, Trash2 } from 'lucide-react';
import { toast, confirmDialog } from '../components/ToastHost';
import { priceItemService } from '../services/priceItemService';
import { workCategoryService } from '../services/workCategoryService';
import './hspk-master.css';

const currentRole = () => {
  try {
    const raw = localStorage.getItem('user');
    return raw ? (JSON.parse(raw)?.role || JSON.parse(raw)?.user?.role || '') : '';
  } catch { return ''; }
};

const TABS = [
  { id: 'BAHAN', label: 'Bahan' },
  { id: 'ALAT', label: 'Alat' },
  { id: 'UPAH', label: 'Jasa (Upah)' },
  { id: '', label: 'All Item' },
];

const fmtRp = (v) => Number(v || 0).toLocaleString('id-ID');

// Format input harga: hanya digit, tampil dengan pemisah ribuan (titik).
const fmtPriceInput = (value) => {
  const digits = String(value).replace(/\D/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('id-ID');
};

const emptyForm = { type: 'BAHAN', name: '', unit: '', price: '', period: String(new Date().getFullYear()), grade: 'A', workCategoryId: '' };

// Pilihan tipe master; urutan & label sama dengan tab.
const TYPE_OPTIONS = TABS.filter((t) => t.id);

export default function HspkMasterTab() {
  const role = currentRole();
  const canWrite = ['OWNER', 'ADMIN', 'PERENCANA'].includes(role);
  const canDelete = ['OWNER', 'ADMIN'].includes(role);

  const [tab, setTab] = useState('BAHAN');
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, pageSize: 50 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState('');
  const [grade, setGrade] = useState('');
  const [categories, setCategories] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const scopeRef = useRef('');

  const load = useCallback(async (pageNum = 1) => {
    const scope = JSON.stringify({ tab, search, period, grade, pageNum });
    scopeRef.current = scope;
    setLoading(true);
    try {
      const res = await priceItemService.list({
        type: tab || undefined,
        q: search || undefined,
        period: period || undefined,
        grade: grade || undefined,
        page: pageNum,
        pageSize: 50,
      });
      if (scopeRef.current !== scope) return;
      const data = Array.isArray(res?.data) ? res.data : [];
      setRows(data);
      if (res?.pagination) setPagination(res.pagination);
    } catch (e) {
      toast.error(e.message || 'Gagal memuat data master.');
    } finally {
      if (scopeRef.current === scope) setLoading(false);
    }
  }, [tab, search, period, grade]);

  useEffect(() => { load(1); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    workCategoryService.getAll().then((all) => setCategories((all || []).filter((c) => c.isActive))).catch(() => {});
  }, []);

  const openCreate = () => {
    setEditId('');
    setForm({ ...emptyForm, type: TABS.some((t) => t.id === tab) ? tab : 'BAHAN', period: period || String(new Date().getFullYear()) });
    setShowForm(true);
  };
  const openEdit = (row) => {
    setEditId(row.id);
    setForm({
      type: row.type || 'BAHAN',
      name: row.name, unit: row.unit, price: fmtPriceInput(row.price),
      period: String(row.period), grade: row.grade || 'A', workCategoryId: row.workCategoryId || '',
    });
    setShowForm(true);
  };

  const submit = async (event) => {
    event.preventDefault();
    const price = Number(String(form.price).replace(/\D/g, ''));
    if (!form.name.trim()) return toast.error('Nama item wajib diisi.');
    if (!form.unit.trim()) return toast.error('Satuan wajib diisi.');
    if (!Number.isFinite(price) || price < 0) return toast.error('Harga harus angka >= 0.');
    const payload = {
      type: form.type || 'BAHAN',
      name: form.name.trim(), unit: form.unit.trim(), price,
      period: Number(form.period), grade: form.grade || null,
      workCategoryId: form.workCategoryId || null,
    };
    const originalType = editId ? (rows.find((row) => row.id === editId)?.type || '') : '';
    const typeChanged = Boolean(originalType) && originalType !== payload.type;
    setSaving(true);
    try {
      if (editId) {
        const res = await priceItemService.update(editId, payload);
        toast.success(res?.message || 'Item master diperbarui.');
        if (typeChanged) {
          const realigned = res?.data?.realignedComponents || 0;
          toast(
            `Tipe diubah ${originalType} → ${payload.type}.`
            + (realigned > 0 ? ` ${realigned} komponen HSPK/RAB ikut disesuaikan.` : '')
            + (tab && tab !== payload.type ? ' Item pindah ke tab lain.' : ''),
            { icon: 'ℹ️' }
          );
        }
      } else {
        const res = await priceItemService.create(payload);
        toast.success(res?.message || 'Item master ditambahkan.');
        if (tab && tab !== payload.type) toast(`Item disimpan sebagai ${payload.type}, tidak tampil di tab ini.`, { icon: 'ℹ️' });
      }
      setShowForm(false);
      load(pagination.page);
    } catch (e) {
      toast.error(e.message || 'Gagal menyimpan item master.');
    } finally { setSaving(false); }
  };

  const remove = async (row) => {
    if (!(await confirmDialog(`Hapus item "${row.name}" dari master?`))) return;
    try {
      const res = await priceItemService.remove(row.id);
      toast.success(res?.message || 'Item master dihapus.');
      load(pagination.page);
    } catch (e) { toast.error(e.message || 'Gagal menghapus item master.'); }
  };

  const toggleSelect = (id) => {
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const toggleSelectAll = () => {
    setSelectedIds((current) => (current.length === rows.length ? [] : rows.map((row) => row.id)));
  };

  const removeSelected = async () => {
    if (selectedIds.length === 0) return;
    if (!(await confirmDialog(`Hapus ${selectedIds.length} item master terpilih?

Item yang masih dipakai komponen HSPK/RAB akan dilewati.`))) return;
    try {
      const res = await priceItemService.removeBulk(selectedIds);
      const skipped = res?.data?.skipped?.length || 0;
      toast.success(res?.message || `${selectedIds.length} item master dihapus.`);
      if (skipped > 0) {
        toast(`Skipped: ${res.data.skipped.map((row) => row.name).slice(0, 5).join(', ')}${skipped > 5 ? ', ...' : ''}`, { icon: '⚠️' });
      }
      setSelectedIds([]);
      load(pagination.page);
    } catch (e) { toast.error(e.message || 'Gagal menghapus item master terpilih.'); }
  };

  const totalPages = Math.max(Math.ceil(pagination.total / pagination.pageSize), 1);
  const categoryById = new Map(categories.map((c) => [c.id, c]));

  return (
    <div className="hspk-master">
      <div className="hspk-master-tabs">
        {TABS.map((t) => (
          <button key={t.id || 'all'} className={tab === t.id ? 'active' : ''} onClick={() => { setTab(t.id); setSearch(''); }} type="button">
            {t.label}
          </button>
        ))}
      </div>

      <div className="hspk-master-toolbar">
        <label className="hspk-search"><Search size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari nama item..." /></label>
        <input value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="Periode" />
        <select value={grade} onChange={(e) => setGrade(e.target.value)}>
          <option value="">Semua grade</option><option value="A">A</option><option value="B">B</option><option value="C">C</option><option value="D">D</option>
        </select>
        <button className="hspk-master-search-btn" onClick={() => load(1)} type="button">Cari</button>
        {canWrite && <button className="hspk-primary" onClick={openCreate} type="button"><Plus size={15} /> Tambah Item</button>}
        {canDelete && selectedIds.length > 0 && (
          <button className="hspk-danger" onClick={removeSelected} type="button">
            <Trash2 size={15} /> Hapus terpilih ({selectedIds.length})
          </button>
        )}
      </div>

      <div className="hspk-master-tablewrap">
        <table className="hspk-master-table">
          <thead>
            <tr>{canDelete && <th className="hspk-check-col"><input type="checkbox" checked={rows.length > 0 && selectedIds.length === rows.length} onChange={toggleSelectAll} title="Pilih semua di halaman ini" /></th>}<th>Nama Item</th><th>Tipe</th><th>Satuan</th><th>Kategori</th><th>Grade</th><th>Periode</th><th>Harga</th>{canWrite && <th></th>}</tr>
          </thead>
          <tbody>
            {loading ? <tr><td colSpan={canDelete ? 9 : 8} className="hspk-empty">Memuat...</td></tr>
              : rows.length === 0 ? <tr><td colSpan={canDelete ? 9 : 8} className="hspk-empty">Belum ada item pada filter ini.</td></tr>
              : rows.map((row) => {
                const cat = categoryById.get(row.workCategoryId);
                return (
                <tr key={row.id} className={selectedIds.includes(row.id) ? 'hspk-row-selected' : ''}>
                  {canDelete && <td className="hspk-check-col"><input type="checkbox" checked={selectedIds.includes(row.id)} onChange={() => toggleSelect(row.id)} /></td>}
                  <td>{row.name}</td>
                  <td>{row.type}</td>
                  <td>{row.unit}</td>
                  <td title={cat?.name || ''}>{cat ? `${cat.code} — ${cat.name}` : 'Tanpa kategori'}</td>
                  <td>{row.grade || '-'}</td>
                  <td>{row.period}</td>
                  <td>{fmtRp(row.price)}</td>
                  {canWrite && (
                    <td className="hspk-master-actions">
                      <button title="Edit" onClick={() => openEdit(row)} type="button"><Pencil size={14} /></button>
                      {canDelete && <button title="Hapus" className="danger" onClick={() => remove(row)} type="button"><Trash2 size={14} /></button>}
                    </td>
                  )}
                </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      <div className="hspk-pagination">
        <button disabled={pagination.page <= 1} onClick={() => load(pagination.page - 1)} type="button">Sebelumnya</button>
        <span>Halaman {pagination.page} dari {totalPages} ({pagination.total} item)</span>
        <button disabled={pagination.page >= totalPages} onClick={() => load(pagination.page + 1)} type="button">Berikutnya</button>
      </div>

      {showForm && (
        <div className="hspk-modal-overlay" onClick={() => setShowForm(false)}>
          <form className="hspk-modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <h3>{editId ? 'Edit item master' : 'Tambah item master'}</h3>
            <label>Tipe
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} required>
                {TYPE_OPTIONS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
              {editId && form.type !== (rows.find((row) => row.id === editId)?.type || form.type) && (
                <small className="hspk-master-typehint">
                  Tipe berubah. Komponen HSPK/RAB yang memakai item ini akan ikut disesuaikan ke {form.type}.
                </small>
              )}
            </label>
            <label>Nama<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
            <label>Satuan<input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} required /></label>
            <label>Harga
              <input
                inputMode="numeric"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: fmtPriceInput(e.target.value) })}
                placeholder="contoh 25.000"
                required
              />
            </label>
            <label>Periode<input value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} /></label>
            <label>Grade
              <select value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })}>
                <option value="A">A</option><option value="B">B</option><option value="C">C</option><option value="D">D</option>
              </select>
            </label>
            <label>Kategori pekerjaan
              <select value={form.workCategoryId} onChange={(e) => setForm({ ...form, workCategoryId: e.target.value })}>
                <option value="">Tanpa kategori</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.code} - {c.name}</option>)}
              </select>
            </label>
            <div className="hspk-modal-actions">
              <button type="button" onClick={() => setShowForm(false)}>Batal</button>
              <button className="hspk-primary" type="submit" disabled={saving}>{saving ? 'Menyimpan...' : 'Simpan'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
