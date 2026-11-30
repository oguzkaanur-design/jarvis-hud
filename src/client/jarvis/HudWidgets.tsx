import { memo, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { motion } from 'motion/react'
import type { WeatherForecast } from '../../shared/types'
import type { City } from '../cities'
import { loadAgenda } from '../agenda'
import { aiSource } from '../ai'
import { weatherLook } from '../weather'
import {
  chatWithJarvis,
  loadFeed,
  loadHome,
  loadMarkets,
  toggleHomeDevice,
  type ChatTurn,
  type FeedItem,
  type HomeResult,
  type MarketQuote,
} from './hudApi'
import { useSystemStats } from './system'
import { formatterFor } from './clock'
import { HudSkeleton, useHudIntro } from './hudKit'

/**
 * Second wave of HUD widgets: Jarvis chat, markets, RSS, smart home and the
 * machine itself. They share the existing card shell and CSS variables so the
 * cockpit stays one surface instead of a collection of embedded apps.
 */

function HudCard({
  title,
  accent,
  delay = 0.5,
  children,
  className,
}: {
  title: string
  accent: string
  delay?: number
  children: ReactNode
  className?: string
}) {
  const intro = useHudIntro()
  return (
    <motion.article
      className={`hud-mini hud-mini--service${className ? ` ${className}` : ''}`}
      initial={intro ? { opacity: 0, y: 48, scale: 0.96 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 120, damping: 18, mass: 0.9, delay }}
    >
      <span className="hud-widget__shine" aria-hidden="true" />
      <header className="hud-mini__head">
        <span className="hud-mini__title">{title}</span>
        <span className="hud-mini__accent">{accent}</span>
      </header>
      {children}
    </motion.article>
  )
}

/* --------------------------------- chat ---------------------------------- */

const CHAT_PROMPTS = [
  'Bugün hava nasıl?',
  'Yarınki toplantım ne zaman?',
  'Günümü kısaca özetle',
]

function zonedDay(tz: string, offsetDays = 0): string {
  const date = new Date(Date.now() + offsetDays * 86_400_000)
  const parts = formatterFor('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '01'
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

function eventTime(start: string, allDay: boolean, tz: string): string {
  if (allDay) return 'tüm gün'
  const date = new Date(start)
  if (!Number.isFinite(date.getTime())) return ''
  return formatterFor('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: tz,
  }).format(date)
}

function weatherContext(weather: WeatherForecast | null, city: City): string {
  const lines = [
    `Şehir: ${city.name}`,
    `Yerel zaman: ${formatterFor('tr-TR', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: city.tz,
    }).format(new Date())}`,
  ]
  if (!weather) {
    lines.push('Hava durumu şu anda okunamadı.')
    return lines.join('\n')
  }
  const current = weather.current
  lines.push(
    `Şu an: ${Math.round(current.temperature)}°C, ${
      weatherLook(current.weatherCode, current.isDay).label
    }, hissedilen ${Math.round(current.apparentTemperature)}°C, nem %${
      current.humidity
    }, rüzgar ${Math.round(current.windSpeed)} km/sa.`,
  )
  const today = weather.daily[0]
  if (today)
    lines.push(
      `Bugün: en düşük ${Math.round(today.min)}°C, en yüksek ${Math.round(
        today.max,
      )}°C, yağış olasılığı %${today.precipitationProbability ?? 0}.`,
    )
  const tomorrow = weather.daily[1]
  if (tomorrow)
    lines.push(
      `Yarın: en düşük ${Math.round(tomorrow.min)}°C, en yüksek ${Math.round(
        tomorrow.max,
      )}°C, yağış olasılığı %${tomorrow.precipitationProbability ?? 0}.`,
    )
  return lines.join('\n')
}

function AiChatWidgetBase({
  city,
  weather,
}: {
  city: City
  weather: WeatherForecast | null
}) {
  const [messages, setMessages] = useState<ChatTurn[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [model, setModel] = useState('')
  const logRef = useRef<HTMLDivElement | null>(null)
  const agendaRef = useRef<{ at: number; text: string } | null>(null)

  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [messages, busy])

  const agendaContext = async (): Promise<string> => {
    const cached = agendaRef.current
    if (cached && Date.now() - cached.at < 60_000) return cached.text
    const days = [zonedDay(city.tz), zonedDay(city.tz, 1)]
    const results = await Promise.all(
      days.map((day) => loadAgenda(day, city.tz).catch(() => null)),
    )
    const lines: string[] = []
    results.forEach((result, index) => {
      const events = result?.events ?? []
      for (const event of events.slice(0, 8))
        lines.push(
          `${index === 0 ? 'Bugün' : 'Yarın'} ${eventTime(
            event.start,
            event.allDay,
            city.tz,
          )} — ${event.title}`,
        )
    })
    const text = lines.length
      ? lines.slice(0, 12).join('\n')
      : 'Takvim bağlı değil ya da bu iki günde etkinlik yok.'
    agendaRef.current = { at: Date.now(), text }
    return text
  }

  const ask = async (question: string) => {
    const text = question.trim()
    if (!text || busy) return
    setError('')
    setDraft('')
    setMessages((current) => [...current, { role: 'user', text }])
    setBusy(true)
    try {
      const context = [
        weatherContext(weather, city),
        `Takvim:\n${await agendaContext()}`,
      ].join('\n\n')
      const reply = await chatWithJarvis(text, context, messages.slice(-6))
      setMessages((current) => [
        ...current,
        { role: 'assistant', text: reply.answer },
      ])
      setModel(reply.model ?? '')
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Jarvis şu anda yanıt veremiyor.',
      )
    } finally {
      setBusy(false)
    }
  }

  const source = aiSource(model)
  return (
    <HudCard
      title="Jarvis AI"
      accent={busy ? 'düşünüyor' : model ? source.label : 'sohbet'}
      delay={0.42}
    >
      <div className="hud-ai">
        <div className="hud-ai__log" ref={logRef} aria-live="polite">
          {messages.length === 0 ? (
            <p className="hud-mini__empty">
              Hava, takvim ve notların hakkında sorabilirsin. Örnek bir soruyla
              başla.
            </p>
          ) : (
            messages.map((message, index) => (
              <p
                key={`${message.role}-${index}`}
                className={`hud-ai__bubble is-${message.role}`}
              >
                {message.text}
              </p>
            ))
          )}
          {busy && <p className="hud-ai__thinking">Jarvis yazıyor…</p>}
        </div>
        <div className="hud-ai__chips">
          {CHAT_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={busy}
              onClick={() => void ask(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
        <form
          className="hud-ai__form"
          onSubmit={(event) => {
            event.preventDefault()
            void ask(draft)
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Jarvis'e sor…"
            aria-label="Jarvis'e mesaj"
            maxLength={600}
          />
          <button type="submit" disabled={busy || !draft.trim()}>
            Gönder
          </button>
        </form>
        {error && <p className="hud-ai__error">{error}</p>}
      </div>
    </HudCard>
  )
}

/* -------------------------------- markets -------------------------------- */

const money = new Intl.NumberFormat('tr-TR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const whole = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 })

function quoteText(quote: MarketQuote): string {
  if (quote.id === 'usd' || quote.id === 'eur')
    return `₺${money.format(quote.price)}`
  return `₺${whole.format(quote.price)}`
}

function changeText(change: number | null): string {
  if (change === null || !Number.isFinite(change)) return ''
  const sign = change > 0 ? '+' : ''
  return `${sign}${change.toLocaleString('tr-TR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`
}

function MarketsWidgetBase() {
  const [quotes, setQuotes] = useState<MarketQuote[] | null>(null)
  const [updatedAt, setUpdatedAt] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const result = await loadMarkets()
      setQuotes(result.quotes)
      setUpdatedAt(result.updatedAt)
      setError('')
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Piyasa verisi alınamadı.',
      )
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <HudCard
      title="Piyasalar"
      accent={loading ? 'güncelleniyor' : error ? 'bağlantı yok' : 'canlı'}
      delay={0.36}
    >
      <div className="hud-markets">
        {quotes ? (
          <ul className="hud-markets__rows">
            {quotes.map((quote) => (
              <li key={quote.id}>
                <span className="hud-markets__label">{quote.label}</span>
                <b>{quoteText(quote)}</b>
                {quote.change !== null && (
                  <em
                    className={
                      quote.change >= 0 ? 'is-up' : 'is-down'
                    }
                  >
                    {changeText(quote.change)}
                  </em>
                )}
              </li>
            ))}
          </ul>
        ) : error ? (
          <p className="hud-mini__empty">{error}</p>
        ) : (
          <HudSkeleton lines={3} />
        )}
        <footer className="hud-markets__foot">
          <span>
            {updatedAt
              ? formatterFor('tr-TR', {
                  hour: '2-digit',
                  minute: '2-digit',
                }).format(updatedAt)
              : '—'}
          </span>
          <button type="button" onClick={() => void load()} disabled={loading}>
            Yenile
          </button>
        </footer>
      </div>
    </HudCard>
  )
}

/* ---------------------------------- feed --------------------------------- */

const FEEDS_KEY = 'murekkep.hud.feeds.v1'
const FEED_DEFAULTS = [
  'https://hnrss.org/frontpage',
  'https://www.webrazzi.com/feed/',
]
const FEED_LIMIT = 4

function readFeeds(): string[] {
  try {
    const raw = window.localStorage.getItem(FEEDS_KEY)
    if (!raw) return FEED_DEFAULTS
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return FEED_DEFAULTS
    const feeds = parsed
      .filter((value): value is string => typeof value === 'string')
      .filter((value) => {
        try {
          const url = new URL(value)
          return url.protocol === 'https:' || url.protocol === 'http:'
        } catch {
          return false
        }
      })
      .slice(0, FEED_LIMIT)
    return feeds.length ? feeds : FEED_DEFAULTS
  } catch {
    return FEED_DEFAULTS
  }
}

function saveFeeds(feeds: string[]) {
  try {
    window.localStorage.setItem(FEEDS_KEY, JSON.stringify(feeds.slice(0, FEED_LIMIT)))
  } catch {
    // Private mode: the session still works.
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

function ago(timestamp: number): string {
  if (!timestamp) return ''
  const diff = Date.now() - timestamp
  if (diff < 60_000) return 'şimdi'
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} dk`
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} sa`
  return `${Math.round(diff / 86_400_000)} gün`
}

function FeedWidgetBase() {
  const [feeds, setFeeds] = useState<string[]>(readFeeds)
  const [items, setItems] = useState<FeedItem[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  const load = async (list: string[]) => {
    setLoading(true)
    try {
      const results = await Promise.all(list.map((url) => loadFeed(url).catch(() => null)))
      const merged = results
        .flatMap((result) => result?.items ?? [])
        .sort((left, right) => right.publishedAt - left.publishedAt)
        .slice(0, 12)
      setItems(merged)
      setError(
        merged.length
          ? ''
          : 'Akışlardan başlık gelmedi; adresleri kontrol et.',
      )
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(feeds)
    const timer = window.setInterval(() => void load(feeds), 5 * 60_000)
    return () => window.clearInterval(timer)
  }, [feeds])

  const addFeed = () => {
    const value = draft.trim()
    if (!/^https?:\/\//i.test(value) || feeds.includes(value)) return
    if (feeds.length >= FEED_LIMIT) return
    const next = [...feeds, value]
    setFeeds(next)
    saveFeeds(next)
    setDraft('')
  }

  const removeFeed = (url: string) => {
    const next = feeds.filter((feed) => feed !== url)
    const safe = next.length ? next : FEED_DEFAULTS
    setFeeds(safe)
    saveFeeds(safe)
  }

  return (
    <HudCard
      title="Haber akışı"
      accent={loading ? 'okunuyor' : `${items.length} başlık`}
      delay={0.46}
    >
      <div className="hud-feed">
        {editing ? (
          <div className="hud-feed__edit">
            <ul>
              {feeds.map((url) => (
                <li key={url}>
                  <span>{hostOf(url)}</span>
                  <button type="button" onClick={() => removeFeed(url)}>
                    Kaldır
                  </button>
                </li>
              ))}
            </ul>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                addFeed()
              }}
            >
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="https://…/feed.xml"
                aria-label="RSS akış adresi"
              />
              <button type="submit" disabled={feeds.length >= FEED_LIMIT}>
                Ekle
              </button>
            </form>
            <button
              type="button"
              className="hud-feed__done"
              onClick={() => setEditing(false)}
            >
              Bitti
            </button>
          </div>
        ) : items.length ? (
          <ul className="hud-feed__list">
            {items.slice(0, 8).map((item) => (
              <li key={item.link}>
                <a href={item.link} target="_blank" rel="noopener noreferrer">
                  <strong>{item.title}</strong>
                  <small>
                    {item.source}
                    {item.publishedAt ? ` · ${ago(item.publishedAt)}` : ''}
                  </small>
                  <span className="sr-only"> (yeni sekmede açılır)</span>
                </a>
              </li>
            ))}
          </ul>
        ) : error ? (
          <p className="hud-mini__empty">{error}</p>
        ) : (
          <HudSkeleton lines={4} />
        )}
        <div className="hud-feed__actions">
          <button type="button" onClick={() => void load(feeds)} disabled={loading}>
            Yenile
          </button>
          <button type="button" onClick={() => setEditing((value) => !value)}>
            Kaynaklar
          </button>
        </div>
      </div>
    </HudCard>
  )
}

/* ------------------------------- smart home ------------------------------ */

function HomeWidgetBase() {
  const [home, setHome] = useState<HomeResult | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState('')
  const [loading, setLoading] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const result = await loadHome()
      setHome(result)
      setError(result.error ?? '')
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Cihazlar okunamadı.',
      )
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const toggle = async (id: string, on: boolean) => {
    setPending(id)
    setError('')
    try {
      setHome(await toggleHomeDevice(id, on))
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Cihaz değiştirilemedi.',
      )
    } finally {
      setPending('')
    }
  }

  const source =
    home?.source === 'tapo'
      ? 'tapo'
      : home?.source === 'homeassistant'
        ? 'ev asistanı'
        : 'kurulum'

  return (
    <HudCard
      title="Akıllı ev"
      accent={loading ? 'yoklanıyor' : source}
      delay={0.52}
    >
      <div className="hud-home">
        {home?.configured ? (
          home.devices.length ? (
            <ul className="hud-home__list">
              {home.devices.slice(0, 8).map((device) => (
                <li key={device.id}>
                  <button
                    type="button"
                    className={device.on ? 'is-on' : undefined}
                    aria-pressed={device.on}
                    disabled={pending === device.id}
                    onClick={() => void toggle(device.id, !device.on)}
                    title={`${device.name} — ${device.on ? 'açık' : 'kapalı'}`}
                  >
                    <span aria-hidden="true">
                      {device.kind === 'light' ? '☀' : '⏻'}
                    </span>
                    <strong>{device.name}</strong>
                    <small>{device.on ? 'açık' : 'kapalı'}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hud-mini__empty">
              {error || 'Light veya switch cihazı bulunamadı.'}
            </p>
          )
        ) : (
          <p className="hud-mini__empty">
            {home?.hint ??
              'Akıllı ev için sunucuya Home Assistant veya Tapo bilgileri eklenmeli.'}
          </p>
        )}
        {home?.configured && error && (
          <p className="hud-ai__error">{error}</p>
        )}
        <div className="hud-home__actions">
          <button type="button" onClick={() => void load()} disabled={loading}>
            Yenile
          </button>
        </div>
      </div>
    </HudCard>
  )
}

/* -------------------------------- machine -------------------------------- */

function gb(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—'
  return `${(bytes / 1024 ** 3).toLocaleString('tr-TR', {
    maximumFractionDigits: 1,
  })} GB`
}

function percent(used: number | null, total: number | null): number | null {
  if (used === null || total === null || total <= 0) return null
  return Math.round((used / total) * 100)
}

function Bar({ value }: { value: number | null }) {
  return (
    <span className="hud-sys__bar" aria-hidden="true">
      <i style={{ width: `${value === null ? 0 : Math.max(2, Math.min(100, value))}%` }} />
    </span>
  )
}

function SystemPulseWidgetBase() {
  const stats = useSystemStats()
  const source =
    stats?.source === 'desktop'
      ? 'windows'
      : stats?.source === 'android'
        ? 'android'
        : 'tarayıcı'
  const ram = percent(stats?.ramUsed ?? null, stats?.ramTotal ?? null)
  const disk = percent(stats?.diskUsed ?? null, stats?.diskTotal ?? null)
  const heap = percent(stats?.heapUsed ?? null, stats?.heapLimit ?? null)
  const storage = percent(stats?.storageUsed ?? null, stats?.storageQuota ?? null)

  return (
    <HudCard title="Sistem & pil" accent={source} delay={0.56}>
      {!stats ? (
        <HudSkeleton lines={5} />
      ) : (
        <ul className="hud-sys">
          <li>
            <span>CPU</span>
            <b>
              {stats.cpuLoad !== null
                ? `%${stats.cpuLoad}`
                : `${stats.cpuCores} çekirdek`}
            </b>
            <Bar value={stats.cpuLoad} />
          </li>
          <li>
            <span>RAM</span>
            <b>
              {stats.ramTotal !== null
                ? `${gb(stats.ramUsed)} / ${gb(stats.ramTotal)}`
                : stats.heapLimit !== null
                  ? `${gb(stats.heapUsed)} / ${gb(stats.heapLimit)} JS`
                  : 'yok'}
            </b>
            <Bar value={stats.ramTotal !== null ? ram : heap} />
          </li>
          <li>
            <span>Disk</span>
            <b>
              {stats.diskTotal !== null
                ? `${gb(stats.diskUsed)} / ${gb(stats.diskTotal)}`
                : stats.storageQuota !== null
                  ? `${gb(stats.storageUsed)} / ${gb(stats.storageQuota)} site`
                  : 'yok'}
            </b>
            <Bar value={stats.diskTotal !== null ? disk : storage} />
          </li>
          <li>
            <span>Pil</span>
            <b>
              {stats.battery !== null
                ? `%${stats.battery}${stats.charging ? ' · şarjda' : ''}`
                : 'API yok'}
            </b>
            <Bar value={stats.battery} />
          </li>
          <li>
            <span>Ağ</span>
            <b>{stats.connection}</b>
          </li>
        </ul>
      )}
      {stats?.source === 'browser' && (
        <p className="hud-sys__hint">
          Tarayıcı CPU yükünü ve disk kullanımını vermez; burada çekirdek sayısı,
          pil ve site kotası gösterilir.
        </p>
      )}
    </HudCard>
  )
}

/*
 * The board re-renders on a drag, a size toggle or a weather tick. Memoised
 * exports keep each card out of that work unless its own props changed.
 */
export const AiChatWidget = memo(AiChatWidgetBase)
export const MarketsWidget = memo(MarketsWidgetBase)
export const FeedWidget = memo(FeedWidgetBase)
export const HomeWidget = memo(HomeWidgetBase)
export const SystemPulseWidget = memo(SystemPulseWidgetBase)
