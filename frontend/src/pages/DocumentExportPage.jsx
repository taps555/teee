import { useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import ProjectSelector from '../components/ProjectSelector';
import { useProjects } from '../hooks/useProjects';
import { useAccess } from '../contexts/AccessContext';
import { documentExportService } from '../services/documentExportService';
import '../styles/DocumentExportPage.css';

const ORDER = ['rekap', 'rab', 'bv', 'ts'];
const LABEL = { rekap: 'REKAP', rab: 'RAB', bv: 'BV', ts: 'TS' };
const SELLING_DOCS = new Set(['rekap', 'rab']);

const MODE_OPTIONS = [
  { value: 'COMBINED', label: 'RAP + RAB (harga jual)' },
  { value: 'RAB', label: 'RAB saja (harga jual)' },
  { value: 'RAP', label: 'RAP saja (modal)' },
];

export default function DocumentExportPage({ initialProjectId = null }) {
  const { projects, loading: projectsLoading } = useProjects();
  const { can, hasOverride } = useAccess();
  const canSelling = can('rab', 'MANAGE') || hasOverride('rab');

  const [projectId, setProjectId] = useState(initialProjectId || '');
  const [catalog, setCatalog] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState([]);
  const [mode, setMode] = useState('COMBINED');
  const [rabCategory, setRabCategory] = useState('ALL');
  const [bvCategory, setBvCategory] = useState('ALL');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!projectId && projects.length) setProjectId(projects[0].id);
  }, [projectId, projects]);

  const loadCatalog = async (id) => {
    if (!id) {
      setCatalog(null);
      return;
    }
    setLoading(true);
    setSelected([]);
    try {
      const data = await documentExportService.getCatalog(id);
      setCatalog(data);
      // Default: pilih semua dokumen yang tersedia & boleh diakses.
      const available = (data.documents || [])
        .filter((doc) => doc.available && (canSelling || !SELLING_DOCS.has(doc.code)))
        .map((doc) => doc.code);
      setSelected(available);
    } catch (error) {
      toast.error(error.message || 'Gagal memuat daftar dokumen.');
      setCatalog(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCatalog(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const documents = catalog?.documents || [];
  const categories = catalog?.categories || [];
  const disciplines = catalog?.disciplines || [];

  const orderedSelected = useMemo(
    () => ORDER.filter((code) => selected.includes(code)),
    [selected],
  );

  const toggle = (doc) => {
    if (!doc.available) return;
    if (SELLING_DOCS.has(doc.code) && !canSelling) {
      toast.error('Dokumen ini memuat harga jual. Minta akses Kelola RAB / izin harga jual kepada Owner.');
      return;
    }
    setSelected((current) =>
      current.includes(doc.code)
        ? current.filter((code) => code !== doc.code)
        : [...current, doc.code],
    );
  };

  const pickPreset = (kind) => {
    const allowed = documents.filter(
      (doc) => doc.available && (canSelling || !SELLING_DOCS.has(doc.code)),
    );
    if (kind === 'all') setSelected(allowed.map((doc) => doc.code));
    else if (kind === 'plan') {
      setSelected(allowed.filter((doc) => doc.code === 'rekap' || doc.code === 'rab').map((doc) => doc.code));
    } else {
      setSelected(allowed.filter((doc) => doc.code === 'bv' || doc.code === 'ts').map((doc) => doc.code));
    }
  };

  const handleDownload = async () => {
    if (!projectId) return toast.error('Pilih project dulu.');
    if (!orderedSelected.length) return toast.error('Pilih minimal satu dokumen.');
    setDownloading(true);
    try {
      const blob = await documentExportService.downloadBundle(projectId, {
        documents: orderedSelected,
        options: { rabMode: mode, rabCategory, bvCategory },
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const projectName = (catalog?.project?.name || 'Project').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
      const stamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `Dokumen_${projectName}_${stamp}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success('File Excel berhasil diunduh.');
    } catch (error) {
      toast.error(error.message || 'Gagal mengunduh dokumen.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="docx-page">
      <header className="docx-head">
        <div>
          <div className="docx-crumb">Document · Unduh Dokumen</div>
          <h1>Unduh Dokumen Proyek</h1>
          <p className="docx-sub">
            Pilih dokumen, atur opsi, lalu unduh sebagai satu file Excel berisi sheet gabungan.
          </p>
        </div>
        <div className="docx-proj">
          <div className="docx-proj-label">Project</div>
          <ProjectSelector
            projectId={projectId}
            projectList={projects}
            loading={projectsLoading}
            onChange={(event) => setProjectId(event.target.value)}
          />
        </div>
      </header>

      <div className="docx-toolbar">
        <button type="button" className="docx-pill" onClick={() => pickPreset('all')} disabled={!documents.length}>
          Semua
        </button>
        <button type="button" className="docx-pill" onClick={() => pickPreset('plan')} disabled={!documents.length}>
          Perencanaan
        </button>
        <button type="button" className="docx-pill" onClick={() => pickPreset('nosell')} disabled={!documents.length}>
          Tanpa harga jual
        </button>
        <div className="docx-spacer" />
        <button type="button" className="docx-link" onClick={() => pickPreset('all')} disabled={!documents.length}>
          Pilih semua
        </button>
        <button type="button" className="docx-link" onClick={() => setSelected([])} disabled={!selected.length}>
          Kosongkan
        </button>
        <button type="button" className="docx-link" onClick={() => loadCatalog(projectId)} disabled={loading || !projectId}>
          <RefreshCw size={12} /> Muat ulang
        </button>
      </div>

      <div className="docx-list">
        {loading ? (
          <div className="docx-empty">Memuat daftar dokumen...</div>
        ) : !projectId ? (
          <div className="docx-empty">Pilih project untuk melihat dokumen yang tersedia.</div>
        ) : !documents.length ? (
          <div className="docx-empty">Belum ada dokumen yang bisa diunduh untuk project ini.</div>
        ) : (
          <>
            {documents.map((doc) => {
              const locked = SELLING_DOCS.has(doc.code) && !canSelling;
              const active = selected.includes(doc.code);
              const disabled = !doc.available || locked;
              return (
                <div
                  key={doc.code}
                  className={`docx-doc${active ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}`}
                  onClick={() => (disabled ? undefined : toggle(doc))}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      if (!disabled) toggle(doc);
                    }
                  }}
                >
                  <span className={`docx-check${active ? ' is-on' : ''}`}>{active ? '✓' : ''}</span>
                  <div>
                    <div className="docx-name">{doc.label}</div>
                    <div className="docx-desc">{describe(doc.code)}</div>
                    {doc.warn && <div className="docx-desc docx-desc-warn">{doc.warn}</div>}
                  </div>
                  <div className="docx-meta">
                    <span className="docx-num">{doc.detail}</span>
                    {SELLING_DOCS.has(doc.code) ? (
                      <span className="docx-tag is-sell">{locked ? 'Butuh izin' : 'Harga jual'}</span>
                    ) : (
                      <span className="docx-tag is-off">Tanpa harga</span>
                    )}
                  </div>
                </div>
              );
            })}
            <div className="docx-doc is-disabled" title="Menghasilkan banyak sheet per kategori">
              <span className="docx-check" />
              <div>
                <div className="docx-name">Join Opname</div>
                <div className="docx-desc">Banyak sheet per kategori — unduh di halaman Join Opname</div>
              </div>
              <div className="docx-meta">
                <span className="docx-tag is-off">Terpisah</span>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="docx-actions">
        <div className="docx-sheets">
          {orderedSelected.length ? (
            orderedSelected.map((code, index) => (
              <span key={code} className="docx-chip">
                {String(index + 1).padStart(2, '0')} {LABEL[code]}
              </span>
            ))
          ) : (
            <span className="docx-chip-empty">Belum ada sheet dipilih</span>
          )}
        </div>

        <div className="docx-options">
          <label className="docx-field">
            <span>Mode harga</span>
            <select value={mode} onChange={(event) => setMode(event.target.value)}>
              {MODE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="docx-field">
            <span>Kategori RAB</span>
            <select value={rabCategory} onChange={(event) => setRabCategory(event.target.value)}>
              <option value="ALL">Semua kategori</option>
              {categories.map((category) => (
                <option key={category.code} value={category.code}>
                  {category.name || category.code}
                </option>
              ))}
            </select>
          </label>
          <label className="docx-field">
            <span>Disiplin BV</span>
            <select value={bvCategory} onChange={(event) => setBvCategory(event.target.value)}>
              <option value="ALL">Semua disiplin</option>
              {(disciplines.length ? disciplines : ['GENERAL', 'INTERIOR', 'SIPIL']).map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="docx-foot">
          <div>
            <div className="docx-tally">
              <b>{orderedSelected.length}</b> dokumen · <b>{orderedSelected.length}</b> sheet · 1 file <b>.xlsx</b>
            </div>
            {!canSelling && (
              <div className="docx-warn">
                Role ini belum punya izin harga jual — REKAP & RAB tidak bisa diunduh.
              </div>
            )}
          </div>
          <button
            type="button"
            className="docx-btn"
            onClick={handleDownload}
            disabled={downloading || !orderedSelected.length}
          >
            <Download size={15} /> {downloading ? 'Menyiapkan...' : 'Unduh 1 File Excel'}
          </button>
        </div>
      </div>
    </div>
  );
}

function describe(code) {
  if (code === 'rekap') return 'Ringkasan total per group, dibulatkan ke ribuan';
  if (code === 'rab') return 'Rincian harga per item pekerjaan';
  if (code === 'bv') return 'Volume, dimensi, dan keterangan pekerjaan';
  return 'Bobot dan progres per periode';
}
