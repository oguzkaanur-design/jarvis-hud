import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PageColor, PageTemplate } from '../shared/types'

type Group = 'basic' | 'planner'

export const TEMPLATE_GROUPS: { id: Group; label: string }[] = [
  { id: 'basic', label: 'Temel' },
  { id: 'planner', label: 'Planlayıcı' },
]

export const TEMPLATES: {
  id: PageTemplate
  label: string
  group: Group
}[] = [
  { id: 'blank', label: 'Boş sayfa', group: 'basic' },
  { id: 'lined', label: 'Çizgili', group: 'basic' },
  { id: 'lined-narrow', label: 'Çizgili (dar)', group: 'basic' },
  { id: 'lined-wide', label: 'Çizgili (geniş)', group: 'basic' },
  { id: 'grid', label: 'Kareli', group: 'basic' },
  { id: 'grid-narrow', label: 'Kareli (dar)', group: 'basic' },
  { id: 'grid-wide', label: 'Kareli (geniş)', group: 'basic' },
  { id: 'dot', label: 'Noktalı', group: 'basic' },
  { id: 'dot-narrow', label: 'Noktalı (dar)', group: 'basic' },
  { id: 'dot-wide', label: 'Noktalı (geniş)', group: 'basic' },
  { id: 'oxford', label: 'Oxford', group: 'basic' },
  { id: 'checklist', label: 'Kontrol listesi', group: 'planner' },
  { id: 'week', label: 'Haftalık plan', group: 'planner' },
  { id: 'month', label: 'Aylık plan', group: 'planner' },
]

export const PAGE_TINTS: { id: PageColor; label: string }[] = [
  { id: 'default', label: 'Varsayılan' },
  { id: 'peach', label: 'Şeftali' },
  { id: 'yellow', label: 'Sarı' },
  { id: 'mint', label: 'Nane' },
  { id: 'sky', label: 'Gökyüzü' },
  { id: 'lilac', label: 'Lila' },
  { id: 'pink', label: 'Pembe' },
]

export const templateLabel = (id: PageTemplate): string =>
  TEMPLATES.find((item) => item.id === id)?.label ?? 'Boş sayfa'

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
}

/** Samsung Notes' "Note style" sheet: page pattern plus a thumbnail grid. */
export function SheetStyleModal({
  template,
  pageColor,
  onChange,
  onClose,
}: {
  template: PageTemplate
  pageColor: PageColor
  onChange: (patch: { template?: PageTemplate; pageColor?: PageColor }) => void
  onClose: () => void
}) {
  const [group, setGroup] = useState<Group>(
    TEMPLATES.find((item) => item.id === template)?.group ?? 'basic',
  )
  useEscape(onClose)

  return createPortal(
    <div className="modal" role="dialog" aria-modal="true" aria-label="Not stili">
      <button
        type="button"
        className="modal__scrim"
        aria-label="Kapat"
        onClick={onClose}
      />
      <div className="modal__card modal__card--style">
        <div className="modal__head">
          <h2>Not stili</h2>
          <button type="button" className="icon-btn" aria-label="Kapat" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="style__cover">
          <div className="style__cover-slot">
            <span className="style__plus" aria-hidden="true">
              +
            </span>
            <small>Kapak ekle</small>
          </div>
          <div className="style__cover-slot style__cover-slot--on">
            <span
              className="style__page-preview"
              data-template={template}
              data-page={pageColor}
            />
            <small>Sayfa</small>
          </div>
        </div>

        <div className="style__tabs" role="tablist" aria-label="Sayfa stilleri">
          {TEMPLATE_GROUPS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={group === item.id}
              className={group === item.id ? 'on' : ''}
              onClick={() => setGroup(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="style__grid">
          {TEMPLATES.filter((item) => item.group === group).map((item) => (
            <button
              key={item.id}
              type="button"
              className={template === item.id ? 'style__item style__item--on' : 'style__item'}
              onClick={() => onChange({ template: item.id })}
            >
              <span className="tpl" data-template={item.id} data-page={pageColor} />
              <small>{item.label}</small>
            </button>
          ))}
        </div>

        <div className="style__foot">
          <span className="style__hint">Seçtiğin sayfa hemen uygulanır.</span>
          <button type="button" className="style__apply" onClick={onClose}>
            Tamam
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The pastel page tints from Samsung's "Page settings" sheet. */
export function PageColorModal({
  pageColor,
  template,
  onChange,
  onClose,
}: {
  pageColor: PageColor
  template: PageTemplate
  onChange: (patch: { pageColor?: PageColor }) => void
  onClose: () => void
}) {
  useEscape(onClose)

  return createPortal(
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label="Sayfa rengi"
    >
      <button
        type="button"
        className="modal__scrim"
        aria-label="Kapat"
        onClick={onClose}
      />
      <div className="modal__card modal__card--tint">
        <div className="modal__head">
          <h2>Sayfa rengi</h2>
          <button type="button" className="icon-btn" aria-label="Kapat" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal__body">
          <div className="tint-row" role="group" aria-label="Sayfa rengi">
            {PAGE_TINTS.map((tint) => (
              <button
                key={tint.id}
                type="button"
                className={
                  pageColor === tint.id ? 'tint tint--on' : 'tint'
                }
                data-tint={tint.id}
                title={tint.label}
                aria-label={tint.label}
                onClick={() => onChange({ pageColor: tint.id })}
              />
            ))}
          </div>
          <div className="tint-preview" data-template={template} data-page={pageColor}>
            <span className="tint-preview__lines" aria-hidden="true" />
            <p>
              Sayfa rengi, çizgili ve kareli desenlerin arkasına geçer. Karanlık
              temada yazı rengi kendiliğinden koyulaşır.
            </p>
          </div>
        </div>
        <div className="style__foot">
          <span className="style__hint">Tüm sayfa için geçerli.</span>
          <button type="button" className="style__apply" onClick={onClose}>
            Tamam
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
