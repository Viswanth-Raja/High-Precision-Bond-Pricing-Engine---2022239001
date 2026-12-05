# Pinned Node.js 22 LTS runtime for deterministic reproducibility
FROM node:22.17.0-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vitest.config.ts ./
COPY src ./src
COPY ui ./ui
COPY tests ./tests

RUN npm run build && npm test

FROM node:22.17.0-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/tests ./tests

EXPOSE 3000

# Default one-command end-to-end evaluation & invariant verification
# Override with `node dist/server/index.js` to launch the interactive Web UI + REST API.
CMD ["node", "dist/cli/evaluate.js"]
