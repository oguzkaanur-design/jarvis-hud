'use strict'

const { URL } = require('node:url')

/** Loopback names a development server may use. */
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** Only pages and the mail client are handed to the operating system. */
const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/**
 * Parses a URL, or returns null. `new URL` is the only judge of what a string
 * means: prefix checks are what let `https://app.example.attacker.example`
 * pass for `https://app.example`.
 *
 * @param {unknown} value
 * @returns {URL | null}
 */
function parseUrl(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    return new URL(trimmed)
  } catch {
    return null
  }
}

/**
 * @param {string} hostname
 * @returns {boolean}
 */
function isLoopbackHostname(hostname) {
  return LOOPBACK_HOSTNAMES.has(String(hostname).toLowerCase())
}

/**
 * Builds the shell's navigation policy around the origin of APP_URL.
 *
 * Only that origin may load inside an Electron window; every other http(s)
 * link is the user's browser's business. Plain http is accepted only for a
 * loopback development server, and only when the caller explicitly allows it
 * (the shell passes `!app.isPackaged`, so a shipped build never does).
 *
 * @param {string} appUrl value of MUREKKEP_URL
 * @param {{ allowLocalDev?: boolean }} [options]
 */
function createUrlGuard(appUrl, options = {}) {
  const base = parseUrl(appUrl)
  if (!base) {
    throw new TypeError('MUREKKEP_URL geçerli bir adres değil.')
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new TypeError('MUREKKEP_URL yalnızca http:// veya https:// olabilir.')
  }
  if (base.username || base.password) {
    throw new TypeError('MUREKKEP_URL kullanıcı adı ya da parola içermemeli.')
  }
  const localDev = options.allowLocalDev === true && isLoopbackHostname(base.hostname)
  if (base.protocol === 'http:' && !localDev) {
    throw new TypeError(
      'MUREKKEP_URL http:// yalnızca geliştirme sırasında localhost için kullanılabilir.',
    )
  }

  const origin = base.origin
  const protocol = base.protocol
  const hostname = base.hostname
  const port = base.port

  /**
   * True when `candidate` is a page of this deployment: same protocol, host,
   * port and therefore the same origin. Everything else — including
   * `<origin>.attacker.example`, plain http on an https app, `file:`,
   * `javascript:` and unparsable strings — is false.
   *
   * @param {unknown} candidate
   * @returns {boolean}
   */
  function isAppUrl(candidate) {
    const target = parseUrl(candidate)
    if (!target) return false
    if (target.username || target.password) return false
    if (target.protocol !== protocol) return false
    if (target.hostname !== hostname) return false
    if (target.port !== port) return false
    return target.origin === origin
  }

  /**
   * Like `isAppUrl`, plus `blob:` URLs minted by the app page. The batch-print
   * preview opens as `window.open(blobUrl)`, and a blob URL can only be created
   * by a document of that origin, so it cannot smuggle another site in.
   *
   * @param {unknown} candidate
   * @returns {boolean}
   */
  function isAppWindowUrl(candidate) {
    if (isAppUrl(candidate)) return true
    const target = parseUrl(candidate)
    return Boolean(target && target.protocol === 'blob:' && target.origin === origin)
  }

  /**
   * The value to hand to `shell.openExternal`, or null when the link must not
   * reach the operating system at all (`file:`, `ms-settings:`, `smb:`, …).
   *
   * @param {unknown} candidate
   * @returns {string | null}
   */
  function externalTarget(candidate) {
    const target = parseUrl(candidate)
    if (!target) return null
    if (!EXTERNAL_PROTOCOLS.has(target.protocol)) return null
    return target.href
  }

  return { origin, isAppUrl, isAppWindowUrl, externalTarget }
}

module.exports = { createUrlGuard, isLoopbackHostname, parseUrl }
