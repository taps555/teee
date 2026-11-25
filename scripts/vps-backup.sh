#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

# Konfigurasi default (dapat di-override lewat environment variable)
APP_DIR="${APP_DIR:-/opt/divescorp-app}"
BACKUP_ROOT="${BACKUP_ROOT:-/opt/backups/divescorp}"
KEEP_PREDEPLOY_DB="${KEEP_PREDEPLOY_DB:-5}"
KEEP_DAILY_DB="${KEEP_DAILY_DB:-7}"
KEEP_UPLOADS_SNAPSHOTS="${KEEP_UPLOADS_SNAPSHOTS:-5}"

MODE="${1:-daily}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"
}

resolve_backup_root() {
  if mkdir -p "$BACKUP_ROOT" 2>/dev/null && [ -w "$BACKUP_ROOT" ]; then
    return 0
  fi

  if command -v sudo >/dev/null 2>&1 && sudo -n mkdir -p "$BACKUP_ROOT" 2>/dev/null; then
    sudo -n chown -R "$(id -u):$(id -g)" "$BACKUP_ROOT" 2>/dev/null || true
    if [ -w "$BACKUP_ROOT" ]; then
      return 0
    fi
  fi

  local fallback_root="${HOME:-/tmp}/backups/divescorp"
  log "PERINGATAN: Tidak memiliki izin tulis di $BACKUP_ROOT; menggunakan fallback $fallback_root"
  BACKUP_ROOT="$fallback_root"
  mkdir -p "$BACKUP_ROOT"
}

resolve_backup_root

rotate_files() {
  local dir="$1"
  local pattern="$2"
  local keep="$3"
  local start_line=$((keep + 1))

  (ls -1t "$dir"/$pattern 2>/dev/null || true) | tail -n +"$start_line" | while IFS= read -r old_file; do
    [ -n "$old_file" ] && rm -f -- "$old_file"
  done
}

rotate_dirs() {
  local dir="$1"
  local pattern="$2"
  local keep="$3"
  local start_line=$((keep + 1))

  (ls -1dt "$dir"/$pattern 2>/dev/null || true) | tail -n +"$start_line" | while IFS= read -r old_dir; do
    [ -n "$old_dir" ] && rm -rf -- "$old_dir"
  done
}

backup_database() {
  local category="$1"
  local keep_count="$2"
  local target_dir="$BACKUP_ROOT/db/$category"
  local out_file="$target_dir/${category}_${TIMESTAMP}.dump"
  local tmp_file="${out_file}.tmp"

  mkdir -p "$target_dir"
  cd "$APP_DIR"

  local db_container_id
  local db_running
  db_container_id="$(docker compose ps -q db 2>/dev/null || true)"
  db_running="false"
  if [ -n "$db_container_id" ]; then
    db_running="$(docker inspect -f '{{.State.Running}}' "$db_container_id" 2>/dev/null || echo false)"
  fi
  if [ -z "$db_container_id" ] || [ "$db_running" != "true" ]; then
    if [ "$category" = "predeploy" ]; then
      log "PERINGATAN: Container 'db' belum berjalan (kemungkinan deploy pertama). Pre-deploy backup dilewati."
      return 0
    fi
    log "ERROR: Container 'db' tidak sedang berjalan. Backup database dibatalkan."
    return 1
  fi

  log "Memulai backup database ($category) ke $out_file ..."
  if ! docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$tmp_file"; then
    rm -f "$tmp_file"
    log "ERROR: pg_dump gagal dijalankan!"
    return 1
  fi

  if [ ! -s "$tmp_file" ]; then
    rm -f "$tmp_file"
    log "ERROR: File hasil pg_dump kosong!"
    return 1
  fi

  mv "$tmp_file" "$out_file"
  local size_human
  size_human="$(du -h "$out_file" | cut -f1)"
  log "Backup database ($category) selesai: $out_file ($size_human)"

  rotate_files "$target_dir" "${category}_*.dump" "$keep_count"
  log "Rotasi backup database ($category): menyimpan maks $keep_count file terakhir."
}

backup_uploads() {
  local src_dir="$APP_DIR/backend_uploads"
  local uploads_backup_root="$BACKUP_ROOT/uploads"
  local snapshots_dir="$uploads_backup_root/snapshots"
  local latest_link="$uploads_backup_root/latest"
  local new_snap="$snapshots_dir/snapshot_${TIMESTAMP}"

  if [ ! -d "$src_dir" ]; then
    log "INFO: Direktori $src_dir belum ada, backup foto dilewati."
    return 0
  fi

  if ! command -v rsync >/dev/null 2>&1; then
    log "ERROR: 'rsync' belum terpasang. Pasang terlebih dahulu dengan: sudo apt-get update && sudo apt-get install -y rsync"
    return 1
  fi

  mkdir -p "$snapshots_dir"
  log "Memulai backup incremental foto dari $src_dir ..."

  if [ -L "$latest_link" ] && [ -d "$latest_link" ]; then
    local prev_snap
    prev_snap="$(readlink -f "$latest_link")"
    rsync -a --delete --link-dest="$prev_snap" "$src_dir/" "$new_snap/"
  else
    rsync -a --delete "$src_dir/" "$new_snap/"
  fi

  ln -sfn "$new_snap" "$latest_link"
  rotate_dirs "$snapshots_dir" "snapshot_*" "$KEEP_UPLOADS_SNAPSHOTS"
  log "Backup foto selesai: $new_snap (menyimpan maks $KEEP_UPLOADS_SNAPSHOTS snapshot terakhir via hardlink)."
}

backup_storage() {
  local src_dir="$APP_DIR/backend_storage"
  local dest_dir="$BACKUP_ROOT/storage"

  if [ ! -d "$src_dir" ]; then
    log "INFO: Direktori $src_dir belum ada, backup storage arsip dilewati."
    return 0
  fi

  if ! command -v rsync >/dev/null 2>&1; then
    log "ERROR: 'rsync' belum terpasang untuk backup storage."
    return 1
  fi

  mkdir -p "$dest_dir"
  rsync -a "$src_dir/" "$dest_dir/"
  log "Backup storage arsip selesai: $dest_dir"
}

case "$MODE" in
  predeploy)
    backup_database "predeploy" "$KEEP_PREDEPLOY_DB"
    ;;
  daily)
    backup_database "daily" "$KEEP_DAILY_DB"
    backup_uploads
    backup_storage
    log "Penggunaan disk saat ini:"
    df -h "$BACKUP_ROOT" | tail -n 1 || true
    ;;
  *)
    echo "Penggunaan: $0 {predeploy|daily}" >&2
    exit 1
    ;;
esac
