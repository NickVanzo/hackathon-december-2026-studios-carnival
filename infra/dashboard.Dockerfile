# Build context: ./dashboard  (see infra/cloudbuild.yaml)

# ── Stage 1: build ──────────────────────────────────────────────────────────
FROM node:22-alpine AS builder
RUN corepack enable && corepack prepare pnpm@10 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# NEXT_PUBLIC_* vars are baked into the client bundle at build time. Only
# non-empty values are written, so an unset arg keeps the code's default
# (an empty ENV would be inlined as "" and defeat the `??` fallback).
ARG NEXT_PUBLIC_MPC_SERVER_URL
ARG NEXT_PUBLIC_VAULT_FACTORY
ARG NEXT_PUBLIC_GUARDRAIL_MCP_ENTRY
ARG NEXT_PUBLIC_REOWN_PROJECT_ID
RUN for v in NEXT_PUBLIC_MPC_SERVER_URL NEXT_PUBLIC_VAULT_FACTORY NEXT_PUBLIC_GUARDRAIL_MCP_ENTRY NEXT_PUBLIC_REOWN_PROJECT_ID; do \
      val=$(printenv "$v" || true); \
      if [ -n "$val" ]; then echo "$v=$val" >> .env.production; fi; \
    done
# Drop the raw build args so empty ones aren't inlined; values come from .env.production
RUN env -u NEXT_PUBLIC_MPC_SERVER_URL -u NEXT_PUBLIC_VAULT_FACTORY -u NEXT_PUBLIC_GUARDRAIL_MCP_ENTRY -u NEXT_PUBLIC_REOWN_PROJECT_ID pnpm build

# ── Stage 2: runtime ─────────────────────────────────────────────────────────
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=8080
# Next.js standalone server must bind to 0.0.0.0 inside Cloud Run
ENV HOSTNAME=0.0.0.0

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
# The standalone server serves public/ (carousel videos) only if it is copied next to it
COPY --from=builder /app/public ./public

USER node
EXPOSE 8080

CMD ["node", "server.js"]
