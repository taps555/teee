# Multi-stage build using node:20-alpine
FROM node:20-alpine AS base
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

# Stage 1: Install dependencies
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
COPY prisma ./prisma/
# Puppeteer dipakai hanya oleh scripts/ (PDF offline), bukan runtime server.
# Lewati download Chromium (~150-200MB) saat build image.
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
RUN npm ci

# Stage 2: Builder
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Run prisma generate during build if Prisma is configured
RUN if [ -f "prisma/schema.prisma" ]; then npx prisma generate; fi

# Next.js standalone build step (supports Next.js standalone or Express fallback)
RUN if grep -q '"next"' package.json; then \
      npm run build || npx next build; \
    else \
      mkdir -p .next/standalone .next/static; \
    fi

# Stage 3: Runner
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Copy application files and dependencies
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/src ./src
COPY --from=builder /app/public ./public
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/fonts ./fonts
COPY --from=builder /app/migrations ./migrations
COPY --from=builder /app/server.js ./server.js
COPY --from=builder /app/.next ./.next

# Configure entrypoint script for auto-migration
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && \
    chmod +x /usr/local/bin/docker-entrypoint.sh

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.js"]

