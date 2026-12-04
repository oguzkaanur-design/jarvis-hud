'use strict'

/**
 * The shell's navigation policy, wired to webContents events.
 *
 * It lives here rather than inside main.cjs so the tests drive the same code
 * that guards the window: a policy that is only correct in the policy module
 * protects nothing.
 */

/**
 * Hands a link to the operating system when the policy allows it (http, https,
 * mailto) and never lets a missing browser or mail handler become an unhandled
 * rejection in the main process.
 *
 * @param {{ externalTarget: (url: unknown) => string | null }} guard
 * @param {{ openExternal: (url: string) => Promise<unknown> }} shell
 * @returns {(url: unknown) => void}
 */
function createExternalOpener(guard, shell) {
  return (url) => {
    const target = guard.externalTarget(url)
    if (!target) return
    shell.openExternal(target).catch(() => {
      // No handler for this scheme on this machine: the window stays as it is.
    })
  }
}

/**
 * Installs the guard on one webContents: popups, clicks, server redirects and
 * the windows those popups open. Every shell window calls this, and a popup
 * child inherits the same rules instead of starting unguarded.
 *
 * @param {object} contents webContents, or a test double with the same shape
 * @param {{ isAppUrl: (url: unknown) => boolean, isAppWindowUrl: (url: unknown) => boolean }} guard
 * @param {(url: unknown) => void} openExternal
 */
function installNavigationGuard(contents, guard, openExternal) {
  contents.setWindowOpenHandler(({ url }) => {
    if (guard.isAppWindowUrl(url)) return { action: 'allow' }
    openExternal(url)
    return { action: 'deny' }
  })

  contents.on('will-navigate', (event, url) => {
    if (guard.isAppUrl(url)) return
    event.preventDefault()
    openExternal(url)
  })

  // A server-side 30x leaves the origin without a click, so it gets the same
  // check as one. Sub-frames are left alone: only the top level can replace the
  // notebook, and a frame cannot reach the preload API.
  contents.on('will-redirect', (event, url, _isInPlace, isMainFrame) => {
    if (isMainFrame === false) return
    if (guard.isAppUrl(url)) return
    event.preventDefault()
    openExternal(url)
  })

  // window.open(..., '_blank') children — with or without `noopener` — start
  // with no guards of their own.
  contents.on('did-create-window', (child) => {
    if (child?.webContents) {
      installNavigationGuard(child.webContents, guard, openExternal)
    }
  })
}

module.exports = { createExternalOpener, installNavigationGuard }
