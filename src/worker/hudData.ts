import type { Env } from './auth'

/**
 * Data the HUD widgets read through the Worker.
 *
 * Everything here is server-side on purpose: RSS and market APIs do not send
 * CORS headers, and the Tapo/Home Assistant credentials must never reach the
 * browser. The routes in `app.ts` only add session/origin checks around these
 * functions.
 */

/* ---------------------------------- RSS ---------------------------------- */

export type FeedItem = {
  title: string
  link: string
  source: string
  publishedAt: number
}

export type FeedResult = {
  title: string
  url: string
  items: FeedItem[]
  fetchedAt: number
}

const FEED_TTL_MS = 5 * 60_000
const FEED_TIMEOUT_MS = 8_000
const FEED_MAX_CHARS = 600_000
const FEED_MAX_ITEMS = 15
const feedCache = new Map<string, { at: number; result: FeedResult }>()

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number(dec)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
}

const stripTags = (value: string): string =>
  decodeEntities(
    value
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<[^>]*>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim()

function tag(block: string, names: string[]): string {
  for (const name of names) {
    const match = new RegExp(
      `<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`,
      'i',
    ).exec(block)
    if (match?.[1] !== undefined) return match[1]
  }
  return ''
}

function atomLink(block: string): string {
  const matches = block.match(/<link\b[^>]*>/gi) ?? []
  for (const match of matches) {
    if (!/rel=["'](?:alternate|self)["']/i.test(match)) continue
    const href = /href=["']([^"']+)["']/i.exec(match)
    if (href?.[1]) return href[1]
  }
  const bare = /<link\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(block)
  return bare?.[1] ?? ''
}

function publishTime(block: string): number {
  const raw = tag(block, ['pubDate', 'published', 'updated', 'dc:date'])
  const parsed = raw ? Date.parse(stripTags(raw)) : Number.NaN
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Accepts the two shapes that cover almost every feed: RSS 2.0 `<item>` and
 * Atom `<entry>`. A full XML parser is not worth its weight here; feeds that are
 * not well-formed XML fail in the same way a browser reader would show them.
 */
export function parseFeed(xml: string, sourceUrl: string): FeedResult {
  const blocks = [
    ...(xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? []),
    ...(xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? []),
  ]
  const title =
    stripTags(tag(xml, ['title'])) ||
    stripTags(tag(xml.slice(0, 4000), ['title'])) ||
    new URL(sourceUrl).hostname

  const seen = new Set<string>()
  const items: FeedItem[] = []
  for (const block of blocks) {
    const itemTitle = stripTags(tag(block, ['title']))
    const link = (
      stripTags(tag(block, ['link'])) || atomLink(block)
    ).trim()
    if (!itemTitle || !/^https?:\/\//i.test(link) || seen.has(link)) continue
    seen.add(link)
    items.push({
      title: itemTitle.slice(0, 300),
      link,
      source: title.slice(0, 120),
      publishedAt: publishTime(block),
    })
  }
  items.sort((left, right) => right.publishedAt - left.publishedAt)
  return {
    title: title.slice(0, 120),
    url: sourceUrl,
    items: items.slice(0, FEED_MAX_ITEMS),
    fetchedAt: Date.now(),
  }
}

/** Only public http(s) hosts; the Worker must not be a proxy into a LAN. */
export function feedTarget(raw: string): URL | null {
  if (!raw || raw.length > 500) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.username || url.password) return null
  if (url.port && url.port !== '80' && url.port !== '443') return null
  const host = url.hostname.toLowerCase()
  const ipv6 = host.replace(/^\[|\]$/g, '')
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    ipv6 === '::1' ||
    ipv6 === '::' ||
    ipv6.startsWith('::ffff:127.') ||
    /^(?:fc|fd|fe80)/.test(ipv6) ||
    /^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(
      host,
    )
  )
    return null
  return url
}

export async function loadFeed(raw: string): Promise<FeedResult> {
  const url = feedTarget(raw)
  if (!url) throw new Error('Geçerli bir http(s) akış adresi gir.')
  const key = url.toString()
  const cached = feedCache.get(key)
  if (cached && Date.now() - cached.at < FEED_TTL_MS) return cached.result

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS)
  try {
    let target = url
    let response: Response | null = null
    // Follow redirects by hand so a public feed cannot bounce the Worker into
    // localhost, a LAN address or cloud metadata after the first check.
    for (let hop = 0; hop < 4; hop += 1) {
      response = await fetch(target, {
        headers: {
          accept:
            'application/rss+xml, application/atom+xml, application/xml, text/xml',
          'user-agent': 'MurekkepHUD/1.0 (+https://murekkep.app)',
        },
        redirect: 'manual',
        signal: controller.signal,
      })
      if (response.status < 300 || response.status >= 400) break
      const location = response.headers.get('location')
      if (!location) throw new Error('Akış boş bir yönlendirme döndürdü.')
      const next = feedTarget(new URL(location, target).toString())
      if (!next)
        throw new Error('Akış güvenli olmayan bir adrese yönlendiriyor.')
      target = next
      response = null
    }
    if (!response) throw new Error('Akış çok fazla yönlendirme yaptı.')
    if (!response.ok) throw new Error(`Akış yanıtı ${response.status}.`)
    const xml = (await response.text()).slice(0, FEED_MAX_CHARS)
    const result = parseFeed(xml, key)
    if (!result.items.length) throw new Error('Akışta okunacak başlık bulunamadı.')
    if (feedCache.size > 80) feedCache.clear()
    feedCache.set(key, { at: Date.now(), result })
    return result
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError')
      throw new Error('Akış zaman aşımına uğradı.')
    throw cause instanceof Error ? cause : new Error('Akış okunamadı.')
  } finally {
    clearTimeout(timer)
  }
}

/* -------------------------------- markets -------------------------------- */

export type MarketQuote = {
  id: 'usd' | 'eur' | 'btc' | 'eth'
  label: string
  price: number
  change: number | null
}

export type MarketsResult = { quotes: MarketQuote[]; updatedAt: number }

const MARKET_TTL_MS = 60_000
let marketCache: { at: number; result: MarketsResult } | null = null

async function fetchJson(url: string, timeoutMs = 7000): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'MurekkepHUD/1.0' },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Yanıt ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

async function fxRates(): Promise<{ usd: number; eur: number } | null> {
  try {
    const json = (await fetchJson(
      'https://api.frankfurter.dev/v1/latest?base=TRY&symbols=USD,EUR',
    )) as { rates?: Record<string, number> }
    const usd = Number(json?.rates?.USD)
    const eur = Number(json?.rates?.EUR)
    if (usd > 0 && eur > 0) return { usd: 1 / usd, eur: 1 / eur }
  } catch {
    // Fall through to the second free source.
  }
  try {
    const json = (await fetchJson('https://open.er-api.com/v6/latest/TRY')) as {
      rates?: Record<string, number>
    }
    const usd = Number(json?.rates?.USD)
    const eur = Number(json?.rates?.EUR)
    if (usd > 0 && eur > 0) return { usd: 1 / usd, eur: 1 / eur }
  } catch {
    // No FX source answered.
  }
  return null
}

async function cryptoRates(): Promise<
  { btc: { price: number; change: number | null }; eth: { price: number; change: number | null } } | null
> {
  try {
    const json = (await fetchJson(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=try&include_24hr_change=true',
    )) as Record<string, { try?: number; try_24h_change?: number }>
    const btc = Number(json?.bitcoin?.try)
    const eth = Number(json?.ethereum?.try)
    if (!(btc > 0) || !(eth > 0)) return null
    return {
      btc: {
        price: btc,
        change: Number.isFinite(json.bitcoin?.try_24h_change)
          ? Number(json.bitcoin?.try_24h_change)
          : null,
      },
      eth: {
        price: eth,
        change: Number.isFinite(json.ethereum?.try_24h_change)
          ? Number(json.ethereum?.try_24h_change)
          : null,
      },
    }
  } catch {
    return null
  }
}

export async function loadMarkets(): Promise<MarketsResult> {
  if (marketCache && Date.now() - marketCache.at < MARKET_TTL_MS)
    return marketCache.result
  const [fx, crypto] = await Promise.all([fxRates(), cryptoRates()])
  const quotes: MarketQuote[] = []
  if (fx) {
    quotes.push({ id: 'usd', label: 'USD/TRY', price: fx.usd, change: null })
    quotes.push({ id: 'eur', label: 'EUR/TRY', price: fx.eur, change: null })
  }
  if (crypto) {
    quotes.push({
      id: 'btc',
      label: 'BTC/TRY',
      price: crypto.btc.price,
      change: crypto.btc.change,
    })
    quotes.push({
      id: 'eth',
      label: 'ETH/TRY',
      price: crypto.eth.price,
      change: crypto.eth.change,
    })
  }
  if (!quotes.length) throw new Error('Piyasa verisi şu anda alınamadı.')
  const result = { quotes, updatedAt: Date.now() }
  marketCache = { at: Date.now(), result }
  return result
}

/* ---------------------------------- rates --------------------------------- */

/** TRY per one unit of each currency; the finance tab's single source. */
export type RatesResult = {
  base: 'TRY'
  rates: Record<string, number>
  updatedAt: number
  source: 'frankfurter' | 'er-api'
}

const RATE_CODES = [
  'USD',
  'EUR',
  'GBP',
  'CHF',
  'JPY',
  'CAD',
  'AUD',
  'SEK',
  'NOK',
  'DKK',
] as const

let rateCache: { at: number; result: RatesResult } | null = null

/** Both free sources quote "foreign per 1 TRY"; the app needs the inverse. */
function tryRates(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object') return null
  const table = (raw as { rates?: Record<string, unknown> }).rates
  if (!table || typeof table !== 'object') return null
  const rates: Record<string, number> = { TRY: 1 }
  for (const code of RATE_CODES) {
    const perTry = Number(table[code])
    if (perTry > 0 && Number.isFinite(perTry)) rates[code] = 1 / perTry
  }
  return Object.keys(rates).length > 1 ? rates : null
}

export async function loadRates(): Promise<RatesResult> {
  if (rateCache && Date.now() - rateCache.at < MARKET_TTL_MS) {
    return rateCache.result
  }
  const symbols = RATE_CODES.join(',')
  const attempts: { source: RatesResult['source']; url: string }[] = [
    {
      source: 'frankfurter',
      url: `https://api.frankfurter.dev/v1/latest?base=TRY&symbols=${symbols}`,
    },
    { source: 'er-api', url: 'https://open.er-api.com/v6/latest/TRY' },
  ]
  for (const attempt of attempts) {
    try {
      const rates = tryRates(await fetchJson(attempt.url))
      if (!rates) continue
      const result: RatesResult = {
        base: 'TRY',
        rates,
        updatedAt: Date.now(),
        source: attempt.source,
      }
      rateCache = { at: Date.now(), result }
      return result
    } catch {
      // Try the next free source.
    }
  }
  throw new Error('Kur verisi şu anda alınamadı.')
}

/* ------------------------------- smart home ------------------------------ */

export type HomeDevice = {
  id: string
  name: string
  kind: 'light' | 'switch'
  on: boolean
  room?: string
}

export type HomeResult = {
  configured: boolean
  source: 'homeassistant' | 'tapo' | null
  devices: HomeDevice[]
  hint?: string
  error?: string
}

const HOME_TIMEOUT_MS = 8000
const HA_DEVICES_TTL_MS = 20_000
const TAPO_DEVICES_TTL_MS = 15_000

type HaState = {
  entity_id?: string
  state?: string
  attributes?: { friendly_name?: string; area_name?: string }
}

type HomeCache = { at: number; devices: HomeDevice[] }
const haCache = new Map<string, HomeCache>()
let tapoCache: HomeCache | null = null

function clean(value: unknown, limit = 160): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

function haKind(entityId: string): 'light' | 'switch' {
  return entityId.startsWith('light.') ? 'light' : 'switch'
}

async function haFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), HOME_TIMEOUT_MS)
  try {
    return await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

async function loadHomeAssistant(env: Env): Promise<HomeResult> {
  const base = (env.HA_URL ?? '').trim().replace(/\/+$/, '')
  const token = (env.HA_TOKEN ?? '').trim()
  const cached = haCache.get(base)
  if (cached && Date.now() - cached.at < HA_DEVICES_TTL_MS)
    return { configured: true, source: 'homeassistant', devices: cached.devices }
  try {
    const response = await haFetch(`${base}/api/states`, token)
    if (!response.ok)
      return {
        configured: true,
        source: 'homeassistant',
        devices: [],
        error: `Home Assistant yanıtı ${response.status}.`,
      }
    const states = (await response.json()) as HaState[]
    const devices: HomeDevice[] = []
    for (const state of Array.isArray(states) ? states : []) {
      const id = clean(state.entity_id, 120)
      if (!id.startsWith('light.') && !id.startsWith('switch.')) continue
      devices.push({
        id,
        name: clean(state.attributes?.friendly_name) || id,
        kind: haKind(id),
        on: state.state === 'on',
        room: clean(state.attributes?.area_name) || undefined,
      })
    }
    devices.sort((left, right) => left.name.localeCompare(right.name, 'tr'))
    haCache.set(base, { at: Date.now(), devices })
    return { configured: true, source: 'homeassistant', devices }
  } catch (cause) {
    return {
      configured: true,
      source: 'homeassistant',
      devices: [],
      error:
        cause instanceof Error && cause.name === 'AbortError'
          ? 'Home Assistant zaman aşımına uğradı.'
          : 'Home Assistant’a ulaşılamadı (adres dışarıdan erişilebilir mi?).',
    }
  }
}

type TapoDevice = {
  deviceId?: string
  alias?: string
  deviceName?: string
  deviceModel?: string
  deviceType?: string
  status?: string | number
}

type TapoEnvelope = {
  error_code?: number
  msg?: string
  result?: {
    token?: string
    deviceList?: TapoDevice[]
  }
}

let tapoToken = ''
let tapoTokenAt = 0

const tapoEndpoint = (env: Env): string =>
  (env.TAPO_API_URL ?? '').trim() || 'https://n-wap.tplinkcloud.com'

async function tapoPost(env: Env, body: unknown): Promise<TapoEnvelope> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), HOME_TIMEOUT_MS)
  try {
    const response = await fetch(tapoEndpoint(env), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Tapo yanıtı ${response.status}.`)
    return (await response.json()) as TapoEnvelope
  } finally {
    clearTimeout(timer)
  }
}

async function tapoLogin(env: Env): Promise<string> {
  if (tapoToken && Date.now() - tapoTokenAt < 45 * 60_000) return tapoToken
  const envelope = await tapoPost(env, {
    method: 'login',
    params: {
      appType: 'Tapo_Android',
      cloudUserName: (env.TAPO_EMAIL ?? '').trim(),
      cloudPassword: (env.TAPO_PASSWORD ?? '').trim(),
      terminalUUID: crypto.randomUUID(),
    },
  })
  const token = clean(envelope.result?.token, 400)
  if (envelope.error_code !== 0 || !token)
    throw new Error(
      envelope.error_code === -20601 || envelope.error_code === -20004
        ? 'Tapo hesabı veya şifresi reddedildi.'
        : 'Tapo bulutuna giriş yapılamadı.',
    )
  tapoToken = token
  tapoTokenAt = Date.now()
  return token
}

async function tapoDeviceList(env: Env): Promise<TapoDevice[]> {
  const token = await tapoLogin(env)
  const envelope = await tapoPost(env, {
    method: 'getDeviceList',
    params: { token },
  })
  if (envelope.error_code !== 0) {
    tapoToken = ''
    throw new Error('Tapo cihaz listesi alınamadı.')
  }
  return Array.isArray(envelope.result?.deviceList)
    ? envelope.result!.deviceList!
    : []
}

async function loadTapo(env: Env): Promise<HomeResult> {
  if (tapoCache && Date.now() - tapoCache.at < TAPO_DEVICES_TTL_MS)
    return { configured: true, source: 'tapo', devices: tapoCache.devices }
  try {
    const list = await tapoDeviceList(env)
    const devices: HomeDevice[] = list
      .map((device) => {
        const id = clean(device.deviceId, 120)
        const type = (device.deviceType ?? '').toUpperCase()
        if (!id || (!type.includes('PLUG') && !type.includes('BULB')))
          return null
        return {
          id,
          name: clean(device.alias || device.deviceName) || clean(device.deviceModel) || 'Tapo',
          kind: type.includes('BULB') ? ('light' as const) : ('switch' as const),
          on: String(device.status ?? '0') === '1',
        }
      })
      .filter((device): device is HomeDevice => Boolean(device))
    devices.sort((left, right) => left.name.localeCompare(right.name, 'tr'))
    tapoCache = { at: Date.now(), devices }
    return { configured: true, source: 'tapo', devices }
  } catch (cause) {
    return {
      configured: true,
      source: 'tapo',
      devices: [],
      error: cause instanceof Error ? cause.message : 'Tapo cihazları okunamadı.',
    }
  }
}

export async function loadHome(env: Env): Promise<HomeResult> {
  const haUrl = (env.HA_URL ?? '').trim()
  const haToken = (env.HA_TOKEN ?? '').trim()
  if (haUrl && haToken) return loadHomeAssistant(env)
  if ((env.TAPO_EMAIL ?? '').trim() && (env.TAPO_PASSWORD ?? '').trim())
    return loadTapo(env)
  return {
    configured: false,
    source: null,
    devices: [],
    hint: 'Sunucu Secrets bölümüne HA_URL + HA_TOKEN ya da TAPO_EMAIL + TAPO_PASSWORD ekleyin.',
  }
}

export async function toggleHome(
  env: Env,
  id: string,
  on: boolean,
): Promise<HomeResult> {
  const current = await loadHome(env)
  if (!current.configured) return current
  const device = current.devices.find((item) => item.id === id)
  if (!device) throw new Error('Cihaz bulunamadı.')
  if (current.source === 'homeassistant') {
    const base = (env.HA_URL ?? '').trim().replace(/\/+$/, '')
    const response = await haFetch(
      `${base}/api/services/${device.kind === 'light' ? 'light' : 'switch'}/${
        on ? 'turn_on' : 'turn_off'
      }`,
      (env.HA_TOKEN ?? '').trim(),
      { method: 'POST', body: JSON.stringify({ entity_id: id }) },
    )
    if (!response.ok) throw new Error(`Home Assistant yanıtı ${response.status}.`)
  } else {
    const token = await tapoLogin(env)
    const envelope = await tapoPost(env, {
      method: 'passthrough',
      params: {
        token,
        deviceId: id,
        requestData: JSON.stringify({
          method: 'set_device_info',
          params: { device_on: on },
        }),
      },
    })
    if (envelope.error_code !== 0) {
      tapoToken = ''
      throw new Error('Tapo cihazı değiştirilemedi.')
    }
    tapoCache = null
  }
  return loadHome(env)
}
