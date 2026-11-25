#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

APP_DIR="${APP_DIR:-/opt/divescorp-app}"
BACKUP_ROOT="${BACKUP_ROOT:-/opt/backups/divescorp}"

usage() {
  echo "Penggunaan: $0 <path_file_dump> [--yes]"
  echo ""
  echo "Daftar backup tersedia di $BACKUP_ROOT/db:"
  ls -lh "$BACKUP_ROOT"/db/predeploy/*.dump "$BACKUP_ROOT"/db/daily/*.dump 2>/dev/null || echo "  (belum ada file backup)"
  exit 1
}

if [ $# -lt 1 ]; then
  usage
fi

DUMP_FILE="$1"
AUTO_CONFIRM="${2:-}"

if [ ! -f "$DUMP_FILE" ]; then
  echo "ERROR: File backup tidak ditemukan: $DUMP_FILE" >&2
  exit 1
fi

if [ "$AUTO_CONFIRM" != "--yes" ]; then
  echo "PERINGATAN: Proses ini akan MENIMPA database produksi dengan isi dari:"
  echo "  $DUMP_FILE"
  printf "Ketik 'RESTORE' untuk melanjutkan: "
  read -r CONFIRM
  if [ "$CONFIRM" != "RESTORE" ]; then
    echo "Restore dibatalkan."
    exit 0
  fi
fi

cd "$APP_DIR"

echo "=> Menghentikan container backend sementara..."
docker compose stop backend

cleanup() {
  echo "=> Menyalakan kembali container backend..."
  docker compose start backend
}
trap cleanup EXIT

echo "=> Menjalankan pg_restore..."
docker compose exec -T db sh -c 'pg_restore --clean --if-exists --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$DUMP_FILE"

echo "=> Restore database selesai dengan sukses!"
