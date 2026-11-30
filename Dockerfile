# Mürekkep — konteynerde çalıştırma (kişisel/şirket içi kullanım)
#
# Uygulama bir Cloudflare Worker + statik SPA'dır.
#
# Çalışma zamanı: `wrangler dev`, **Node.js** üzerinde.
#   Neden Node: wrangler, istekleri Miniflare'a undici `dispatcher` ile yönlendirir;
#   Bun'un `fetch()` bu dispatcher'ı yok saydığı için Bun altında her istek
#   "Wrangler can't forward requests to your Worker under Bun" → HTTP 503 döner.
#   (oven-sh/bun#39247)
#   * Vite dev sunucusu yok, @cloudflare/vite-plugin'in iç haberleşmesi yok.
#   * Worker workerd içinde çalışır, statik varlıklar dist/client'tan sunulur.
#   * Ortam değişkenleri /app/.dev.vars'tan okunur (compose salt okunur bağlar).
#
# Bun yalnızca DERLEME aşamasında kullanılır: hızlı `bun install` + `vite build`.
#
# Gerekli ortam: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY,
# APP_ORIGIN; isteğe bağlı GEMINI_API_KEY, GROQ_API_KEY.

FROM oven/bun:1 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM oven/bun:1 AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Yalnızca istemci varlıkları: dist/client (wrangler.jsonc -> assets.directory).
# Eklentinin dev sunucusu bu adımda çalışmaz, sadece build kancaları kullanılır.
RUN bun x vite build

FROM node:22-slim AS runtime
WORKDIR /app

# workerd (Workers runtime) TLS için sistem CA deposunu ister; slim imajda yoksa
# "No CA certificates were loaded from the system" hatası verip açılmaz.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    WRANGLER_SEND_METRICS=false

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json wrangler.jsonc ./
COPY src ./src

EXPOSE 8090

# 8090: tinycld (7090) ve Metis'in 80/443'üyle çakışmayan port.
# --ip 0.0.0.0: yayınlanan portun konteyner dışından erişilebilmesi için.
# Konfigürasyon kök dizindeki wrangler.jsonc'dir; bu yüzden .dev.vars da
# /app/.dev.vars olarak bulunur. `npx` yerel node_modules'taki wrangler'ı kullanır.
CMD ["npx", "wrangler", "dev", "--ip", "0.0.0.0", "--port", "8090"]
