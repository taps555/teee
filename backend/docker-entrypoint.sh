#!/bin/sh
set -e

# Pastikan direktori penyimpanan uploads tersedia
mkdir -p /app/public/uploads/surveys \
         /app/public/uploads/project-covers \
         /app/public/uploads/progress \
         /app/public/uploads/progress-subcon \
         /app/public/uploads/surat-jalan \
         /app/public/uploads/bast \
         /app/public/uploads/complaints \
         /app/public/uploads/survey-3d 2>/dev/null || true

# Run database schema migrations if Prisma is present
if [ -d "prisma/migrations" ] || [ -f "prisma/schema.prisma" ]; then
  echo "=> Running database migrations via Prisma..."
  npx prisma migrate deploy || echo "=> Notice: Prisma migration deploy finished or encountered non-fatal status."
fi

# Execute the main command (e.g. node server.js)
echo "=> Starting application..."
exec "$@"

