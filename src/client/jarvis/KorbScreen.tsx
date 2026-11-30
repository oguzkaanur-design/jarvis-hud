/**
 * Korb inside the Jarvis shell
 * ---------------------------------------------------------------------------
 * A browser-safe shopping list for the times the native Korb app is not on
 * the device. The list is stored in account preferences, so the laptop and a
 * standalone Jarvis APK see the same rows. On a combined Korb build the dock
 * still opens Korb itself; this screen is the fallback and remains reachable
 * from the command palette.
 */
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { KorbItem } from '../korb'

type Props = {
  items: KorbItem[]
  onAdd: (name: string) => void
  onToggle: (id: string) => void
  onQty: (id: string, delta: number) => void
  onRemove: (id: string) => void
  onClearDone: () => void
  onBack: () => void
  /** Present only in the combined Android app. */
  onOpenNative?: () => void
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
        <small>{item.done ? 'alındı' : `${item.qty} adet`}</small>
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

export function KorbScreen({
  items,
  onAdd,
  onToggle,
  onQty,
  onRemove,
  onClearDone,
  onBack,
  onOpenNative,
}: Props) {
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const open = items.filter((item) => !item.done)
  const done = items.filter((item) => item.done)
  const units = open.reduce((sum, item) => sum + item.qty, 0)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const clean = draft.replace(/\s+/g, ' ').trim()
    if (!clean) return
    onAdd(clean)
    setDraft('')
    inputRef.current?.focus()
  }

  return (
    <div className="korb">
      <header className="korb__head">
        <div>
          <p className="korb__eyebrow">
            <span aria-hidden="true">🧺</span> Jarvis · Korb
          </p>
          <h1 className="korb__title">Alışveriş</h1>
          <p className="korb__sub">
            Hesabına bağlı liste · telefon ve bilgisayarda aynı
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

      <section className="korb__stats" aria-label="Liste özeti">
        <div>
          <strong>{open.length}</strong>
          <span>alınacak ürün</span>
        </div>
        <div>
          <strong>{units}</strong>
          <span>toplam adet</span>
        </div>
        <div>
          <strong>{done.length}</strong>
          <span>tamamlanan</span>
        </div>
      </section>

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

      <footer className="korb__foot">
        Bu liste Jarvis hesabında saklanır ve çevrimdışıyken de açılır.
        Barkod, kiler, Pfand ve bütçe özellikleri telefondaki Korb
        uygulamasında kalır.
      </footer>
    </div>
  )
}
