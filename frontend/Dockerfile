# Stage 1: Build React Vite application
FROM node:20-alpine AS builder

WORKDIR /app

# Copy dependency specifications and install dependencies
COPY package.json package-lock.json* ./
RUN npm ci

# Set build-time arguments and environment variables
ARG VITE_API_URL=https://api.divescorp.com
ENV VITE_API_URL=$VITE_API_URL

# Copy frontend source code and compile
COPY . .
RUN npm run build

# Stage 2: Serve compiled assets with Nginx
FROM nginx:alpine AS runner

# Copy built distribution from builder stage
COPY --from=builder /app/dist /usr/share/nginx/html

# Copy custom Nginx configuration for React SPA routing
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]

