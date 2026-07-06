# ─────────────────────────────────────
#  Warhex Online Arena — Dockerfile
# ─────────────────────────────────────
FROM node:20-alpine

WORKDIR /app

# Copy package files and install
COPY package*.json ./
RUN npm ci --omit=dev || npm install

# Copy source
COPY . .

# Ensure data dir exists for JSON fallback
RUN mkdir -p data

# Expose port
ENV PORT=3000
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://localhost:3000/api/health || exit 1

CMD ["node", "server.js"]
