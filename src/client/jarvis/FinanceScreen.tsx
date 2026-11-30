/**
 * Finans sekmesi
 * ---------------------------------------------------------------------------
 * A page of its own next to the cockpit: the lira's live cross rates, a
 * converter that runs on the same numbers, and a manual refresh. Data comes
 * from the Worker's cached `/api/rates` proxy, so the browser never talks to a
 * third-party service directly and the numbers are shared with the HUD's
 * "Piyasalar" card.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { formatterFor } from './clock'
import { loadRates, type RatesResult } from './hudApi'

const NAMES: Record<string, string> = {
  TRY: 'Türk lirası',
  USD: 'Amerikan doları',
  EUR: 'Euro',
  GBP: 'İngiliz sterlini',
  CHF: 'İsviçre frangı',
  JPY: 'Japon yeni',
  CAD: 'Kanada doları',
  AUD: 'Avustralya doları',
  SEK: 'İsveç kronu',
  NOK: 'Norveç kronu',
  DKK: 'Danimarka kronu',
}

/** Cards are ordered by how often the day needs them, not alphabetically. */
const ORDER = ['USD', 'EUR', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK']

function money(value: number, code: string): string {
  if (!Number.isFinite(value)) return '—'
  const digits = Math.abs(value) > 0 && Math.abs(value) < 1 ? 4 : 2
  return new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: code,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)
}

const amountValue = (raw: string) => {
  const parsed = Number(raw.replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
}

export function FinanceScreen({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<RatesResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [amount, setAmount] = useState('1')
  const [from, setFrom] = useState('USD')
  const [to, setTo] = useState('TRY')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const next = await loadRates()
      setData(next)
      setError('')
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Kur verisi alınamadı.',
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 60_000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  const codes = useMemo(() => {
    if (!data) return ['TRY']
    const available = ORDER.filter((code) => Number(data.rates[code]) > 0)
    return ['TRY', ...available]
  }, [data])

  /** TRY per one unit of `code`; the whole tab is built on this one number. */
  const rateOf = useCallback(
    (code: string) => {
      if (code === 'TRY') return 1
      const value = Number(data?.rates[code])
      return value > 0 ? value : Number.NaN
    },
    [data],
  )

  const result = amountValue(amount) * (rateOf(from) / rateOf(to))
  const unitRate = rateOf(from) / rateOf(to)
  const updated = data
    ? formatterFor('tr-TR', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(data.updatedAt)
    : '—'

  return (
    <div className="finance">
      <header className="finance__head">
        <div>
          <p className="finance__eyebrow">Kokpit · Finans</p>
          <h1 className="finance__title" id="finance-title">
            Kurlar
          </h1>
          <p className="finance__sub">
            Türk lirasına göre canlı kur · son güncelleme {updated}
          </p>
        </div>
        <div className="finance__actions">
          <button
            type="button"
            className="finance__refresh"
            onClick={() => void load()}
            disabled={loading}
            aria-busy={loading}
          >
            {loading ? 'Güncelleniyor…' : 'Yenile ↻'}
          </button>
          <button type="button" onClick={onBack}>
            Kokpite dön
          </button>
        </div>
      </header>

      {error && (
        <p className="finance__error" role="alert">
          {error}
          {data ? ' Son bilinen kurlar gösteriliyor.' : ''}
        </p>
      )}

      <section className="finance__rates" aria-labelledby="finance-rates-title">
        <header className="finance-block__head">
          <h2 id="finance-rates-title">Döviz kurları</h2>
          <span>1 birim = ₺</span>
        </header>
        {data ? (
          <ul className="finance__grid">
            {codes.map((code) => {
              const value = rateOf(code)
              return (
                <li
                  className={`finance-rate${code === 'TRY' ? ' is-base' : ''}`}
                  key={code}
                >
                  <span className="finance-rate__code">{code}</span>
                  <strong>{code === 'TRY' ? '₺1,00' : money(value, 'TRY')}</strong>
                  <small>
                    {code === 'TRY'
                      ? 'Taban para birimi'
                      : `1 ₺ = ${money(1 / value, code)}`}
                  </small>
                  <em>{NAMES[code] ?? code}</em>
                </li>
              )
            })}
          </ul>
        ) : error ? (
          <p className="finance__empty">Kurlar yüklenemedi.</p>
        ) : (
          <p className="finance__empty">Kurlar yükleniyor…</p>
        )}
      </section>

      <section
        className="finance-convert"
        aria-labelledby="finance-convert-title"
      >
        <header className="finance-block__head">
          <h2 id="finance-convert-title">Hesap makinesi</h2>
          <span>aynı canlı kurla</span>
        </header>
        <div className="finance-convert__form">
          <label className="finance-field">
            <span>Tutar</span>
            <input
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              aria-label="Çevrilecek tutar"
              autoComplete="off"
            />
          </label>
          <label className="finance-field">
            <span>Kaynak</span>
            <select
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            >
              {codes.map((code) => (
                <option value={code} key={code}>
                  {code} · {NAMES[code] ?? code}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="finance-convert__swap"
            aria-label="Kaynak ve hedef para birimlerini değiştir"
            title="Yer değiştir"
            onClick={() => {
              setFrom(to)
              setTo(from)
            }}
          >
            ⇄
          </button>
          <label className="finance-field">
            <span>Hedef</span>
            <select value={to} onChange={(event) => setTo(event.target.value)}>
              {codes.map((code) => (
                <option value={code} key={code}>
                  {code} · {NAMES[code] ?? code}
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="finance-convert__result" aria-live="polite">
          <strong>{money(result, to)}</strong>
          <small>
            {money(1, from)} = {money(unitRate, to)} · {timeLabel(updated)}{' '}
            itibarıyla
          </small>
        </p>
      </section>

      <footer className="finance__foot">
        Veri: Frankfurter (ECB) ve open.er-api · 60 saniyede bir yenilenir. Altın
        ve borsa bu sekmede yer almıyor.
      </footer>
    </div>
  )
}

/** Keeps the footer sentence readable when no time is known yet. */
const timeLabel = (time: string) => (time === '—' ? 'son güncelleme' : time)
