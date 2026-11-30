import jarvisCss from './jarvis.css?inline'
import bentoCss from './bento.css?inline'
import effectsCss from './effects.css?inline'
import hudCss from './hud.css?inline'

const STYLE_ID = 'jarvis-shell-styles'
const CSS = [jarvisCss, bentoCss, effectsCss, hudCss].join('\n')

/**
 * The notes screen is the original Mürekkep app and must not inherit any of the
 * Jarvis shell. Keeping the Jarvis CSS in one removable style element lets the
 * notes view fall back to the untouched style.css instead of fighting a few
 * hundred overrides with even more overrides.
 */
export function setJarvisStyles(enabled: boolean): void {
  if (typeof document === 'undefined') return
  const existing = document.getElementById(STYLE_ID)
  if (!enabled) {
    existing?.remove()
    return
  }
  if (existing) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
}
