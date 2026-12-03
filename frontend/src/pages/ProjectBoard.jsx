import React, { useState, useMemo, useRef } from 'react';
import styles from '../styles/ProjectBoard.module.css';
import {
  Search,
  Bell,
  Grid,
  Filter,
  ArrowUpDown,
  ChevronDown,
  Plus,
  Calendar,
  MoreHorizontal,
  Camera,
  Trash2,
  Loader2,
  X,
  RefreshCw,
  Building2,
} from 'lucide-react';
import CreateProjectModal from '../components/CreateProjectModal';
import { useProjects } from '../hooks/useProjects';
import { useAccess } from '../contexts/AccessContext';
import { projectService } from '../services/projectService';
import { fileUrl } from '../services/api';
import toast from 'react-hot-toast';

const ProjectBoard = ({ onProjectClick }) => {
  const { can } = useAccess();
  // Tombol buat proyek mengikuti Pengaturan > Akses (Project: Kelola).
  const canManageProject = can('project', 'MANAGE');
  const { projects, loading, error, refresh: loadProjects } = useProjects();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPhase, setSelectedPhase] = useState('ALL'); // 'ALL' | 'PLANNING' | 'CONSTRUCTION' | 'ISSUE'
  const [sortBy, setSortBy] = useState('newest'); // 'newest' | 'oldest' | 'name_asc' | 'name_desc' | 'progress_desc' | 'progress_asc'

  // Cover image upload state
  const fileInputRef = useRef(null);
  const [targetProjectId, setTargetProjectId] = useState(null);
  const [uploadingProjectId, setUploadingProjectId] = useState(null);

  // Filter & Sort Logic
  const filteredAndSorted = useMemo(() => {
    // 1. Filter
    const result = projects.filter((p) => {
      // Phase Filter
      const phaseUpper = (p.phase || 'PLANNING').toUpperCase();
      if (selectedPhase === 'PLANNING' && phaseUpper !== 'PLANNING') return false;
      if (selectedPhase === 'CONSTRUCTION' && phaseUpper !== 'CONSTRUCTION') return false;
      if (selectedPhase === 'ISSUE' && phaseUpper !== 'ISSUE DETECTED') return false;

      // Search Query Filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const nameMatch = (p.name || '').toLowerCase().includes(q);
        const clientMatch = (p.client?.name || '').toLowerCase().includes(q);
        const locMatch = (p.location || '').toLowerCase().includes(q);
        if (!nameMatch && !clientMatch && !locMatch) return false;
      }

      return true;
    });

    // 2. Sort
    result.sort((a, b) => {
      switch (sortBy) {
        case 'name_asc':
          return (a.name || '').localeCompare(b.name || '', 'id', { sensitivity: 'base' });
        case 'name_desc':
          return (b.name || '').localeCompare(a.name || '', 'id', { sensitivity: 'base' });
        case 'progress_desc':
          return (b.progress ?? 0) - (a.progress ?? 0);
        case 'progress_asc':
          return (a.progress ?? 0) - (b.progress ?? 0);
        case 'oldest':
          return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
        case 'newest':
        default:
          return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      }
    });

    return result;
  }, [projects, selectedPhase, searchQuery, sortBy]);

  // Handle Cover Picker Click
  const handleOpenCoverPicker = (e, projectId) => {
    e.stopPropagation();
    setTargetProjectId(projectId);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  // Handle Cover File Selected
  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !targetProjectId) return;

    if (!file.type.startsWith('image/')) {
      toast.error('File harus berupa gambar (JPG, PNG, WEBP, GIF).');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      toast.error('Ukuran gambar tidak boleh melebihi 10MB.');
      return;
    }

    const currentProjectId = targetProjectId;
    setUploadingProjectId(currentProjectId);
    const toastId = toast.loading('Mengunggah gambar cover...');

    try {
      await projectService.uploadCover(currentProjectId, file);
      toast.success('Cover proyek berhasil diperbarui!', { id: toastId });
      await loadProjects();
    } catch (err) {
      console.error('Upload cover error:', err);
      toast.error(err.message || 'Gagal mengunggah cover proyek.', { id: toastId });
    } finally {
      setUploadingProjectId(null);
      setTargetProjectId(null);
    }
  };

  // Handle Delete / Reset Cover to Default Placeholder
  const handleDeleteCover = async (e, projectId, projectName) => {
    e.stopPropagation();
    if (!window.confirm(`Kembalikan cover proyek "${projectName}" ke placeholder default?`)) {
      return;
    }

    setUploadingProjectId(projectId);
    const toastId = toast.loading('Menghapus cover proyek...');

    try {
      await projectService.deleteCover(projectId);
      toast.success('Cover dikembalikan ke placeholder default.', { id: toastId });
      await loadProjects();
    } catch (err) {
      console.error('Delete cover error:', err);
      toast.error(err.message || 'Gagal menghapus cover proyek.', { id: toastId });
    } finally {
      setUploadingProjectId(null);
    }
  };

  const renderCard = (project) => {
    const activeCategories = (project.workCategories || [])
      .filter((entry) => entry.isActive !== false && entry.workCategory?.isActive !== false)
      .map((entry) => ({
        code: String(entry.workCategory?.code || '').toUpperCase(),
        grade: entry.grade || null,
      }))
      .filter((entry) => entry.code && entry.code !== 'GENERAL');

    const categoryLabel = activeCategories.map((entry) => entry.code).join(' · ') || 'BELUM DIATUR';
    const gradeLabel = activeCategories
      .filter((entry) => entry.grade)
      .map((entry) => `${entry.code}: ${entry.grade}`)
      .join(' · ');

    const hasCustomCover = Boolean(project.coverImage);

    return (
      <div
        key={project.id}
        className={`${styles.kanbanCard} cursor-pointer hover:ring-2 hover:ring-[#d4af37] transition-all`}
        onClick={() => onProjectClick && onProjectClick(project.id)}
      >
        {/* Cover Container (Fixed Height & Aspect Ratio) */}
        <div className={styles.cardCoverWrapper}>
          {hasCustomCover ? (
            <img
              src={fileUrl(project.coverImage)}
              alt={project.name}
              className={styles.cardImage}
              loading="lazy"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
                if (e.currentTarget.nextElementSibling) {
                  e.currentTarget.nextElementSibling.style.display = 'flex';
                }
              }}
            />
          ) : null}

          {/* Placeholder default (arsitektur dark gold) */}
          <div
            className={styles.cardPlaceholder}
            style={{ display: hasCustomCover ? 'none' : 'flex' }}
          >
            <div className={styles.placeholderIconWrapper}>
              <Building2 size={20} />
            </div>
            <span className={styles.placeholderText}>Belum Ada Cover</span>
          </div>

          {/* Action Button: Ganti & Hapus Cover di Pojok Kanan Atas */}
          <div className={styles.coverActionsGroup}>
            <button
              type="button"
              className={styles.coverActionBtn}
              onClick={(e) => handleOpenCoverPicker(e, project.id)}
              disabled={uploadingProjectId === project.id}
              title={hasCustomCover ? 'Ganti foto cover' : 'Unggah foto cover'}
            >
              {uploadingProjectId === project.id ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Camera size={13} />
              )}
            </button>

            {hasCustomCover && (
              <button
                type="button"
                className={`${styles.coverActionBtn} ${styles.coverActionBtnDanger}`}
                onClick={(e) => handleDeleteCover(e, project.id, project.name)}
                disabled={uploadingProjectId === project.id}
                title="Kembalikan ke placeholder default"
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Card Body */}
        <div className={styles.cardBody}>
          <span className={`${styles.badge} ${styles.badgeCommercial}`}>
            {categoryLabel}
          </span>
          <h4>{project.name}</h4>
          <p className={styles.clientText}>Klien: {project.client?.name || '-'}</p>
          <p className={styles.clientText} style={{ marginBottom: '4px' }}>
            📍 {project.location || '-'}
          </p>
          {gradeLabel && (
            <p className={styles.clientText} style={{ marginBottom: '8px', fontSize: 11 }}>
              {gradeLabel}
            </p>
          )}

          <div className={styles.progressBarContainer}>
            <div className={styles.progressInfo}>
              <span>PROGRES</span>
              <span>{project.progress ?? 0}%</span>
            </div>
            <div className={styles.progressTrack}>
              <div
                className={styles.progressFill}
                style={{ width: `${Math.min(100, Math.max(0, project.progress ?? 0))}%` }}
              ></div>
            </div>
          </div>
        </div>

        {/* Card Footer */}
        <div className={styles.cardFooter}>
          <span className={styles.date}>
            <Calendar size={12} /> {project.hspkPeriod}
          </span>
          <img
            src={`https://i.pravatar.cc/150?u=${project.id}`}
            alt="Penanggung Jawab"
            className={styles.assigneeAvatar}
          />
        </div>
      </div>
    );
  };

  return (
    <div className={styles.boardWrapper}>
      {/* Hidden File Input for Cover Upload */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: 'none' }}
      />

      {/* TOP NAVBAR */}
      <header className={styles.boardNavbar}>
        <h2>PAPAN KERJA PROYEK</h2>
        <div className={styles.boardActions}>
          <div className={styles.searchBox}>
            <Search size={16} className={styles.textGray} />
            <input
              type="text"
              placeholder="Cari proyek, klien, lokasi..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className={styles.searchClearBtn}
                onClick={() => setSearchQuery('')}
                title="Hapus pencarian"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <button className={styles.iconBtn} type="button" title="Notifikasi">
            <Bell size={20} />
          </button>
          <button className={styles.iconBtn} type="button" title="Tampilan Grid">
            <Grid size={20} />
          </button>
          <img src="https://i.pravatar.cc/150?img=11" alt="Pengguna" className={styles.avatar} />
        </div>
      </header>

      {/* TOOLBAR */}
      <div className={styles.boardToolbar}>
        <div className={styles.filterGroup}>
          {/* Filter Dropdown */}
          <div className={styles.toolbarSelectWrapper}>
            <Filter size={14} className={styles.toolbarSelectIcon} />
            <select
              className={styles.toolbarSelect}
              value={selectedPhase}
              onChange={(e) => setSelectedPhase(e.target.value)}
              title="Filter Tahap Proyek"
            >
              <option value="ALL">Semua Tahap</option>
              <option value="PLANNING">Tahap 1: Perencanaan</option>
              <option value="CONSTRUCTION">Tahap 2: Konstruksi</option>
              <option value="ISSUE">Perlu Tindakan</option>
            </select>
            <ChevronDown size={14} className={styles.toolbarSelectChevron} />
          </div>

          {/* Sorting Dropdown */}
          <div className={styles.toolbarSelectWrapper}>
            <ArrowUpDown size={14} className={styles.toolbarSelectIcon} />
            <select
              className={styles.toolbarSelect}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              title="Urutkan Proyek"
            >
              <option value="newest">Urutan: Terbaru</option>
              <option value="oldest">Urutan: Terlama</option>
              <option value="name_asc">Nama Proyek (A - Z)</option>
              <option value="name_desc">Nama Proyek (Z - A)</option>
              <option value="progress_desc">Progres Tertinggi</option>
              <option value="progress_asc">Progres Terendah</option>
            </select>
            <ChevronDown size={14} className={styles.toolbarSelectChevron} />
          </div>

          {/* Count Badge */}
          <span className={styles.toolbarCountBadge}>
            {filteredAndSorted.length} Proyek
          </span>

          {/* Refresh Button */}
          <button
            className={styles.toolbarRefreshBtn}
            onClick={loadProjects}
            disabled={loading}
            type="button"
            title="Muat Ulang Data Proyek"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>

        {/* Create Project Button — hanya role dengan akses Kelola Project */}
        {canManageProject && (
          <button
            className={styles.createNewBtn}
            onClick={() => setIsModalOpen(true)}
            type="button"
          >
            <Plus size={16} /> BUAT PROYEK BARU
          </button>
        )}
      </div>

      {/* GRID PROJECTS — 3 kolom, mengalir ke bawah */}
      <div className={styles.gridContainer}>
        {loading ? (
          <div className={styles.emptyState}>
            <RefreshCw size={32} className={`text-[#d4af37] animate-spin`} />
            <p className={styles.textGray}>Memuat daftar proyek...</p>
          </div>
        ) : error ? (
          <div className={styles.emptyState}>
            <p style={{ color: '#ef4444' }}>{error}</p>
            <button
              className={styles.toolbarBtn}
              onClick={loadProjects}
              type="button"
              style={{ marginTop: '8px' }}
            >
              Coba Lagi
            </button>
          </div>
        ) : filteredAndSorted.length === 0 ? (
          <div className={styles.emptyState}>
            <Plus size={32} className={styles.textGray} />
            <p className={styles.textGray}>
              {searchQuery || selectedPhase !== 'ALL'
                ? 'Tidak ada proyek yang sesuai dengan kriteria pencarian atau filter.'
                : 'Belum ada proyek. Klik "Buat Proyek Baru" untuk mulai.'}
            </p>
            {(searchQuery || selectedPhase !== 'ALL') && (
              <button
                type="button"
                className={styles.toolbarBtn}
                style={{ marginTop: '8px' }}
                onClick={() => {
                  setSearchQuery('');
                  setSelectedPhase('ALL');
                }}
              >
                Reset Filter & Pencarian
              </button>
            )}
          </div>
        ) : (
          filteredAndSorted.map(renderCard)
        )}
      </div>

      <CreateProjectModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onProjectCreated={loadProjects}
      />
    </div>
  );
};

export default ProjectBoard;
