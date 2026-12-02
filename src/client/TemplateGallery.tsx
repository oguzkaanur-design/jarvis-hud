import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PageColor, PageTemplate } from '../shared/types'
import { PAGE_TINTS, TEMPLATES } from './SheetStyle'

/**
 * One "start from" page: the same seven starters the new-note menu lists, but
 * shown as a page thumbnail so the choice is visual instead of a line of text.
 */
export type GalleryStarter = {
  id: string
  label: string
  hint: string
  template: PageTemplate
  pageColor?: PageColor
}

/**
 * The 2.0 new-note menu buried fourteen patterns and seven tints behind two
 * small popovers. The gallery is the printed-notebook answer: pick a starter,
 * a page pattern and a tint, then open the sheet.
 */
export function TemplateGallery({
  starters,
  onStarter,
  onCreate,
  onClose,
}: {
  starters: GalleryStarter[]
  onStarter: (id: string) => void
  onCreate: (choice: { template: PageTemplate; pageColor: PageColor }) => void
  onClose: () => void
}) {
  const [template, setTemplate] = useState<PageTemplate>('lined')
  const [pageColor, setPageColor] = useState<PageColor>('default')
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const patternLabel =
    TEMPLATES.find((item) => item.id === template)?.label ?? 'Çizgili'
  const tintLabel =
    PAGE_TINTS.find((item) => item.id === pageColor)?.label ?? 'Varsayılan'

  return createPortal(
    <div
      className="modal gallery"
      role="dialog"
      aria-modal="true"
      aria-label="Şablon galerisi"
    >
      <button
        type="button"
        className="modal__scrim"
        aria-label="Kapat"
        onClick={onClose}
      />
      <div className="modal__card gallery__card">
        <header className="modal__head gallery__head">
          <div>
            <p className="gallery__eyebrow">Mürekkep · Defter</p>
            <h2>Şablon galerisi</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            aria-label="Kapat"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="gallery__body">
          <section className="gallery__starters" aria-labelledby="gallery-starters">
            <h3 id="gallery-starters">Başlangıç sayfaları</h3>
            <div className="gallery__starter-grid">
              {starters.map((starter) => (
                <button
                  key={starter.id}
                  type="button"
                  className="gallery__starter"
                  onClick={() => onStarter(starter.id)}
                >
                  <span
                    className="tpl gallery__starter-page"
                    data-template={starter.template}
                    data-page={starter.pageColor ?? 'default'}
                    aria-hidden="true"
                  />
                  <span className="gallery__starter-name">{starter.label}</span>
                  <span className="gallery__starter-hint">{starter.hint}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="gallery__patterns" aria-labelledby="gallery-patterns">
            <h3 id="gallery-patterns">Sayfa deseni</h3>
            <div
              className="gallery__pattern-grid"
              role="group"
              aria-label="Sayfa deseni"
            >
              {TEMPLATES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={
                    template === item.id
                      ? 'gallery__pattern gallery__pattern--on'
                      : 'gallery__pattern'
                  }
                  aria-pressed={template === item.id}
                  onClick={() => setTemplate(item.id)}
                >
                  <span
                    className="tpl"
                    data-template={item.id}
                    data-page={pageColor}
                    aria-hidden="true"
                  />
                  <small>{item.label}</small>
                </button>
              ))}
            </div>

            <h3>Sayfa rengi</h3>
            <div className="gallery__tints" role="group" aria-label="Sayfa rengi">
              {PAGE_TINTS.map((tint) => (
                <button
                  key={tint.id}
                  type="button"
                  className={pageColor === tint.id ? 'tint tint--on' : 'tint'}
                  data-tint={tint.id}
                  title={tint.label}
                  aria-label={tint.label}
                  aria-pressed={pageColor === tint.id}
                  onClick={() => setPageColor(tint.id)}
                />
              ))}
            </div>
          </section>
        </div>

        <footer className="gallery__foot">
          <p className="gallery__selection">
            <span
              className="tpl gallery__selection-page"
              data-template={template}
              data-page={pageColor}
              aria-hidden="true"
            />
            <span>
              <strong>{patternLabel}</strong>
              <small>
                {tintLabel} · yeni not olarak açılır
              </small>
            </span>
          </p>
          <button
            type="button"
            className="gallery__create"
            onClick={() => onCreate({ template, pageColor })}
          >
            Boş sayfayla başla
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
