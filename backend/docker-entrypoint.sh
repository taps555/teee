#!/bin/sh
set -e

# Run database schema migrations if Prisma is present
if [ -d "prisma/migrations" ] || [ -f "prisma/schema.prisma" ]; then
  echo "=> Running database migrations via Prisma..."
  npx prisma migrate deploy || echo "=> Notice: Prisma migration deploy finished or encountered non-fatal status."
fi

# Execute the main command (e.g. node server.js)
echo "=> Starting application..."
exec "$@"

