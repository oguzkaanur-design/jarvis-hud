/**
 * Korb inside the Jarvis shell
 * ---------------------------------------------------------------------------
 * The combined Android app exposes its Room data through a native bridge. The
 * web page mirrors that snapshot into account preferences, so the laptop shows
 * the same list, pantry, Pfand and cash data as the phone. The list stays fully
 * editable; the other sections are a read-only dashboard until their native
 * mutations are wired.
 *
 * A plain browser has no bridge, so the account list remains the fallback.
 */
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type {
  KorbHistoryItem,
  KorbItem,
  KorbMoneyEntry,
  KorbPantryItem,
  KorbSnapshot,
} from '../korb'

type Props = {
  items: KorbItem[]
  snapshot?: KorbSnapshot
  onAdd: (name: string) => void
  onToggle: (id: string) => void
  onQty: (id: string, delta: number) => void
  onRemove: (id: string) => void
  onClearDone: () => void
  onBack: () => void
  /** Present only in the combined Android app. */
  onOpenNative?: () => void
}

type Tab = 'list' | 'pantry' | 'pfand' | 'money' | 'summary'

const euro = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 2,
})

const dateFmt = new Intl.DateTimeFormat('tr-TR', {
  day: '2-digit',
  month: 'short',
})

const formatEuro = (value: number): string => euro.format(value || 0)
const formatDate = (value: number): string =>
  value > 0 ? dateFmt.format(new Date(value)) : '—'
const formatQty = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(1)

const dayStart = (): number => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

function ItemRow({
  item,
  onToggle,
  onQty,
  onRemove,
}: {
  item: KorbItem
  onToggle: (id: string) => void
  onQty: (id: string, delta: number) => void
  onRemove: (id: string) => void
}) {
  const meta = [
    item.done ? 'alındı' : `${item.qty} ${item.unit || 'adet'}`,
    item.store,
    item.price ? formatEuro(item.price) : '',
  ].filter(Boolean)
  return (
    <li className={`korb-item${item.done ? ' is-done' : ''}`}>
      <button
        type="button"
        className="korb-item__check"
        aria-pressed={item.done}
        aria-label={
          item.done
            ? `${item.name} ürününü yeniden listeye al`
            : `${item.name} ürününü alındı olarak işaretle`
        }
        onClick={() => onToggle(item.id)}
      >
        <span aria-hidden="true">{item.done ? '✓' : ''}</span>
      </button>
      <span className="korb-item__body">
        <strong>{item.name}</strong>
        <small>{meta.join(' · ')}</small>
      </span>
      <span className="korb-item__qty">
        <button
          type="button"
          aria-label={`${item.name} adedini azalt`}
          disabled={item.qty <= 1}
          onClick={() => onQty(item.id, -1)}
        >
          −
        </button>
        <b aria-label={`${item.qty} adet`}>{item.qty}</b>
        <button
          type="button"
          aria-label={`${item.name} adedini artır`}
          disabled={item.qty >= 99}
          onClick={() => onQty(item.id, 1)}
        >
          +
        </button>
      </span>
      <button
        type="button"
        className="korb-item__remove"
        aria-label={`${item.name} ürününü listeden çıkar`}
        onClick={() => onRemove(item.id)}
      >
        ×
      </button>
    </li>
  )
}

function EmptyPanel({ title, children }: { title: string; children: string }) {
  return (
    <div className="korb-empty-state">
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  )
}

export function KorbScreen({
  items,
  snapshot,
  onAdd,
  onToggle,
  onQty,
  onRemove,
  onClearDone,
  onBack,
  onOpenNative,
}: Props) {
  const [draft, setDraft] = useState('')
  const [tab, setTab] = useState<Tab>('list')
  const inputRef = useRef<HTMLInputElement | null>(null)

  const open = items.filter((item) => !item.done)
  const done = items.filter((item) => item.done)
  const units = open.reduce((sum, item) => sum + item.qty, 0)
  const estimated = open.reduce(
    (sum, item) => sum + (item.price ?? 0) * item.qty,
    0,
  )

  const pantry = snapshot?.pantry ?? []
  const pfand = snapshot?.pfand ?? []
  const pendingPfand = pfand.filter((entry) => !entry.returned)
  const returnedPfand = pfand.filter((entry) => entry.returned)
  const pfandTotal = pendingPfand.reduce((sum, entry) => sum + entry.total, 0)
  const returnedTotal = returnedPfand.reduce((sum, entry) => sum + entry.total, 0)
  const money = snapshot?.money ?? []
  const cash = money
    .filter((entry) => entry.account === 'CASH')
    .reduce((sum, entry) => sum + entry.amount, 0)
  const bank = money
    .filter((entry) => entry.account === 'BANK')
    .reduce((sum, entry) => sum + entry.amount, 0)
  const history = [...(snapshot?.history ?? [])].sort(
    (a, b) => b.date - a.date,
  )
  const today = dayStart()
  const inAWeek = today + 7 * 86_400_000
  const lowPantry = pantry.filter((item) => item.qty <= item.min)
  const expiring = pantry.filter(
    (item) => item.expiry !== null && item.expiry >= today && item.expiry <= inAWeek,
  )
  const syncHint = snapshot
    ? `${snapshot.items.length} liste · ${pantry.length} kiler · ${money.length} cebim kaydı`
    : 'Telefon Korb’u henüz bağlanmadı'

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const clean = draft.replace(/\s+/g, ' ').trim()
    if (!clean) return
    onAdd(clean)
    setDraft('')
    inputRef.current?.focus()
  }

  const addFromPantry = (item: KorbPantryItem) => {
    onAdd(item.name)
    setTab('list')
  }

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'list', label: 'Liste', count: open.length },
    { id: 'pantry', label: 'Kiler', count: pantry.length },
    { id: 'pfand', label: 'Pfand', count: pendingPfand.length },
    { id: 'money', label: 'Cebim', count: money.length },
    { id: 'summary', label: 'Özet', count: 0 },
  ]

  return (
    <div className="korb">
      <header className="korb__head">
        <div>
          <p className="korb__eyebrow">
            <span aria-hidden="true">🧺</span> Jarvis · Korb
          </p>
          <h1 className="korb__title">Alışveriş</h1>
          <p className="korb__sub">
            Telefonundaki Korb verisi · {syncHint}
          </p>
        </div>
        <div className="korb__actions">
          {onOpenNative && (
            <button
              type="button"
              className="korb__native"
              onClick={onOpenNative}
            >
              Korb uygulamasını aç ↗
            </button>
          )}
          <button type="button" onClick={onBack}>
            Kokpite dön
          </button>
        </div>
      </header>

      <section className="korb__stats" aria-label="Korb özeti">
        <div>
          <strong>{open.length}</strong>
          <span>alınacak ürün</span>
        </div>
        <div>
          <strong>{units}</strong>
          <span>toplam adet</span>
        </div>
        <div>
          <strong>{estimated > 0 ? formatEuro(estimated) : '—'}</strong>
          <span>tahmini tutar</span>
        </div>
      </section>

      {!snapshot && (
        <p className="korb-sync-note">
          Telefon Korb’u bu sayfaya henüz veri göndermedi. Birleşik APK’da
          Alışveriş’i açtığında liste, kiler, Pfand ve cebim kayıtları burada
          görünür; aşağıdaki liste Jarvis hesabında yedek olarak durur.
        </p>
      )}

      <nav className="korb-tabs" aria-label="Korb bölümleri">
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={`korb-tab${tab === entry.id ? ' is-active' : ''}`}
            aria-current={tab === entry.id ? 'page' : undefined}
            onClick={() => setTab(entry.id)}
          >
            {entry.label}
            {entry.count > 0 && <small>{entry.count}</small>}
          </button>
        ))}
      </nav>

      {tab === 'list' && (
        <>
          <form className="korb-add" onSubmit={submit}>
            <label>
              <span className="sr-only">Alışveriş listesine ürün ekle</span>
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Ürün yaz: süt, ekmek, deterjan…"
                autoComplete="off"
                maxLength={120}
              />
            </label>
            <button type="submit" disabled={!draft.trim()}>
              <span aria-hidden="true">＋</span> Ekle
            </button>
          </form>

          <section className="korb__section" aria-labelledby="korb-open">
            <header className="korb-block__head">
              <h2 id="korb-open">Alınacaklar</h2>
              <span>{open.length ? `${units} adet` : 'liste boş'}</span>
            </header>
            {open.length ? (
              <ul className="korb__list">
                {open.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    onToggle={onToggle}
                    onQty={onQty}
                    onRemove={onRemove}
                  />
                ))}
              </ul>
            ) : (
              <p className="korb__empty">
                Liste boş. Yukarıya bir ürün yaz; Jarvis hesabınla eşitlensin.
              </p>
            )}
          </section>

          {done.length > 0 && (
            <section className="korb__section" aria-labelledby="korb-done">
              <header className="korb-block__head">
                <h2 id="korb-done">Alınanlar</h2>
                <button
                  type="button"
                  className="korb__clear"
                  onClick={onClearDone}
                >
                  Temizle
                </button>
              </header>
              <ul className="korb__list korb__list--done">
                {done.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    onToggle={onToggle}
                    onQty={onQty}
                    onRemove={onRemove}
                  />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {tab === 'pantry' && (
        <section className="korb-panel" aria-labelledby="korb-pantry">
          <header className="korb-block__head">
            <h2 id="korb-pantry">Kiler</h2>
            <span>
              {lowPantry.length
                ? `${lowPantry.length} ürün azalıyor`
                : `${pantry.length} ürün`}
            </span>
          </header>
          {pantry.length ? (
            <ul className="korb-panel__list">
              {pantry.map((item) => {
                const low = item.qty <= item.min
                const expired = item.expiry !== null && item.expiry < today
                return (
                  <li key={item.id} className={`korb-row${low ? ' is-low' : ''}`}>
                    <div className="korb-row__main">
                      <strong>{item.name}</strong>
                      <small>
                        {formatQty(item.qty)} / {formatQty(item.min)} {item.unit}
                        {item.store ? ` · ${item.store}` : ''}
                      </small>
                    </div>
                    <div className="korb-row__meta">
                      {item.expiry !== null && (
                        <span className={expired ? 'korb-badge is-danger' : 'korb-badge'}>
                          {expired ? 'süresi geçti' : formatDate(item.expiry)}
                        </span>
                      )}
                      {low && <span className="korb-badge is-warn">az</span>}
                    </div>
                    <button
                      type="button"
                      className="korb-row__action"
                      onClick={() => addFromPantry(item)}
                    >
                      Listeye ekle
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <EmptyPanel title="Kiler boş">
              Telefonda Korb → Kiler bölümüne ürün eklediğinde burada görünür.
            </EmptyPanel>
          )}
          {onOpenNative && (
            <button type="button" className="korb-panel__native" onClick={onOpenNative}>
              Kileri Korb’da düzenle ↗
            </button>
          )}
        </section>
      )}

      {tab === 'pfand' && (
        <section className="korb-panel" aria-labelledby="korb-pfand">
          <header className="korb-block__head">
            <h2 id="korb-pfand">Pfand</h2>
            <span>{pendingPfand.length} bekleyen</span>
          </header>
          <div className="korb-mini-stats">
            <div>
              <strong>{formatEuro(pfandTotal)}</strong>
              <span>bekleyen iade</span>
            </div>
            <div>
              <strong>{pendingPfand.reduce((sum, entry) => sum + entry.qty, 0)}</strong>
              <span>şişe / kutu</span>
            </div>
            <div>
              <strong>{formatEuro(returnedTotal)}</strong>
              <span>iade edildi</span>
            </div>
          </div>
          {pfand.length ? (
            <ul className="korb-panel__list">
              {pfand.map((entry) => (
                <li
                  key={entry.id}
                  className={`korb-row${entry.returned ? ' is-done' : ''}`}
                >
                  <div className="korb-row__main">
                    <strong>{entry.label}</strong>
                    <small>
                      {entry.qty} × {formatEuro(entry.unitAmount)} ·{' '}
                      {formatDate(entry.createdAt)}
                    </small>
                  </div>
                  <div className="korb-row__meta">
                    <span className={entry.returned ? 'korb-badge' : 'korb-badge is-warn'}>
                      {entry.returned ? 'iade edildi' : 'bekliyor'}
                    </span>
                  </div>
                  <strong className="korb-row__amount">
                    {formatEuro(entry.total)}
                  </strong>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyPanel title="Pfand kaydı yok">
              Telefonda Korb → Pfand bölümünden şişe/kutu eklediğinde burada
              görünür.
            </EmptyPanel>
          )}
          {onOpenNative && (
            <button type="button" className="korb-panel__native" onClick={onOpenNative}>
              Pfand’ı Korb’da işle ↗
            </button>
          )}
        </section>
      )}

      {tab === 'money' && (
        <section className="korb-panel" aria-labelledby="korb-money">
          <header className="korb-block__head">
            <h2 id="korb-money">Cebim</h2>
            <span>{money.length} hareket</span>
          </header>
          <div className="korb-mini-stats">
            <div>
              <strong>{formatEuro(cash)}</strong>
              <span>nakit</span>
            </div>
            <div>
              <strong>{formatEuro(bank)}</strong>
              <span>banka</span>
            </div>
            <div>
              <strong>{formatEuro(cash + bank)}</strong>
              <span>toplam</span>
            </div>
          </div>
          {money.length ? (
            <ul className="korb-panel__list">
              {money.map((entry) => (
                <MoneyRow key={entry.id} entry={entry} />
              ))}
            </ul>
          ) : (
            <EmptyPanel title="Cebim kaydı yok">
              Telefonda Korb → Cebim bölümüne harcama veya gelir eklediğinde
              burada görünür.
            </EmptyPanel>
          )}
          {onOpenNative && (
            <button type="button" className="korb-panel__native" onClick={onOpenNative}>
              Cebimi Korb’da işle ↗
            </button>
          )}
        </section>
      )}

      {tab === 'summary' && (
        <section className="korb-panel" aria-labelledby="korb-summary">
          <header className="korb-block__head">
            <h2 id="korb-summary">Özet</h2>
            <span>{snapshot ? 'telefondan canlı' : 'yerel liste'}</span>
          </header>
          <div className="korb-summary-grid">
            <div className="korb-summary-card">
              <span>Alınacak</span>
              <strong>{open.length}</strong>
              <small>{units} adet · {estimated > 0 ? formatEuro(estimated) : 'fiyat yok'}</small>
            </div>
            <div className="korb-summary-card">
              <span>Kiler</span>
              <strong>{pantry.length}</strong>
              <small>{lowPantry.length} az · {expiring.length} yakında bitiyor</small>
            </div>
            <div className="korb-summary-card">
              <span>Pfand</span>
              <strong>{formatEuro(pfandTotal)}</strong>
              <small>{pendingPfand.length} kayıt bekliyor</small>
            </div>
            <div className="korb-summary-card">
              <span>Cebim</span>
              <strong>{formatEuro(cash + bank)}</strong>
              <small>nakit {formatEuro(cash)} · banka {formatEuro(bank)}</small>
            </div>
          </div>

          <header className="korb-block__head korb-block__head--spaced">
            <h2>Son alışverişler</h2>
            <span>{history.length ? 'fişler' : 'kayıt yok'}</span>
          </header>
          {history.length ? (
            <ul className="korb-panel__list">
              {history.slice(0, 6).map((entry) => (
                <HistoryRow key={entry.id} entry={entry} />
              ))}
            </ul>
          ) : (
            <p className="korb__empty">
              Telefonda bir fiş kaydettiğinde son alışverişler burada listelenir.
            </p>
          )}

          {activeChips(lowPantry, expiring).length > 0 && (
            <div className="korb-chips">
              {activeChips(lowPantry, expiring).map((chip) => (
                <span key={chip} className="korb-chip">
                  {chip}
                </span>
              ))}
            </div>
          )}
          {onOpenNative && (
            <button type="button" className="korb-panel__native" onClick={onOpenNative}>
              Tüm Korb’u telefonda aç ↗
            </button>
          )}
        </section>
      )}

      <footer className="korb__foot">
        Liste düzenlemeleri telefonda Korb’un kendi veritabanına yazılır.
        Kiler, Pfand ve Cebim bu sürümde telefondan okunur; düzenleme için
        Korb uygulamasını kullan.
      </footer>
    </div>
  )
}

function MoneyRow({ entry }: { entry: KorbMoneyEntry }) {
  return (
    <li className="korb-row">
      <div className="korb-row__main">
        <strong>{entry.note || (entry.account === 'CASH' ? 'Nakit' : 'Banka')}</strong>
        <small>
          {entry.account === 'CASH' ? 'nakit' : 'banka'} ·{' '}
          {formatDate(entry.createdAt)}
        </small>
      </div>
      <strong
        className={`korb-row__amount${entry.amount < 0 ? ' is-negative' : ' is-positive'}`}
      >
        {formatEuro(entry.amount)}
      </strong>
    </li>
  )
}

function HistoryRow({ entry }: { entry: KorbHistoryItem }) {
  return (
    <li className="korb-row">
      <div className="korb-row__main">
        <strong>{entry.store || 'Market'}</strong>
        <small>
          {formatDate(entry.date)}
          {entry.pfand > 0 ? ` · Pfand ${formatEuro(entry.pfand)}` : ''}
        </small>
      </div>
      <strong className="korb-row__amount">{formatEuro(entry.total)}</strong>
    </li>
  )
}

function activeChips(
  low: KorbPantryItem[],
  expiring: KorbPantryItem[],
): string[] {
  const chips: string[] = []
  for (const item of low.slice(0, 3)) chips.push(`${item.name} azalıyor`)
  for (const item of expiring.slice(0, 3)) {
    chips.push(`${item.name} yakında bitiyor`)
  }
  return chips
}
