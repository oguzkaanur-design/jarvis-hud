import editorialCss from './editorial.css?inline'

const STYLE_ID = 'murekkep-editorial-styles'

/**
 * The 2.0 surface is a refinement layer: every rule it carries is scoped to
 * `.app--classic`. Keeping it in one removable style element is what lets the
 * classic look fall back to the untouched 1.x `style.css` instead of fighting a
 * few hundred overrides with even more overrides — the same approach as the
 * Jarvis shell styles.
 *
 * The 2.1 components (editor strip, template gallery, sort chips, floating
 * button) do not live here: `notes-2.1.css` always loads so both looks have them.
 */
export function setEditorialStyles(enabled: boolean): void {
  if (typeof document === 'undefined') return
  const existing = document.getElementById(STYLE_ID)
  if (!enabled) {
    existing?.remove()
    return
  }
  if (existing) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = editorialCss
  document.head.appendChild(style)
}
