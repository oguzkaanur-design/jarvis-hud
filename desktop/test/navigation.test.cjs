'use strict'

const { EventEmitter } = require('node:events')
const assert = require('node:assert/strict')
const test = require('node:test')

const { createExternalOpener, installNavigationGuard } = require('../navigation.cjs')
const { createUrlGuard } = require('../url-guard.cjs')

const APP = 'https://murekkep-2lpe3f-preview.freebuff.page'

/** Stands in for webContents: only the two methods the guard uses. */
class FakeContents extends EventEmitter {
  constructor() {
    super()
    this.windowOpenHandler = null
  }

  setWindowOpenHandler(handler) {
    this.windowOpenHandler = handler
  }
}

/** Stands in for Electron's shell, recording what would reach the OS. */
function shellDouble() {
  const opened = []
  return {
    opened,
    shell: {
      openExternal(url) {
        opened.push(url)
        return Promise.resolve()
      },
    },
  }
}

function setup() {
  const guard = createUrlGuard(APP, { allowLocalDev: false })
  const { shell, opened } = shellDouble()
  const contents = new FakeContents()
  installNavigationGuard(contents, guard, createExternalOpener(guard, shell))
  return { contents, guard, opened, shell }
}

/** The slice of a DOM event the guard touches. */
function navigationEvent() {
  return {
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true
    },
  }
}

test('window.open on the app origin and its paths stays in the shell', () => {
  const { contents, opened } = setup()
  assert.deepEqual(contents.windowOpenHandler({ url: APP }), { action: 'allow' })
  assert.deepEqual(contents.windowOpenHandler({ url: `${APP}/` }), { action: 'allow' })
  assert.deepEqual(contents.windowOpenHandler({ url: `${APP}/notes/42?x=1#y` }), {
    action: 'allow',
  })
  assert.equal(opened.length, 0)
})

test('window.open on the attacker suffix is denied and sent to the browser', () => {
  const { contents, opened } = setup()
  const evil = `${APP}.attacker.example/?capture=1`
  assert.deepEqual(contents.windowOpenHandler({ url: evil }), { action: 'deny' })
  // The old startsWith(APP_URL) check let this one through as an app window.
  assert.deepEqual(opened, [evil])
})

test('window.open with a non-web protocol is denied and never launched', () => {
  const { contents, opened } = setup()
  for (const url of ['file:///C:/Windows/System32/calc.exe', 'ms-settings:privacy', 'not a url']) {
    assert.deepEqual(contents.windowOpenHandler({ url }), { action: 'deny' }, url)
  }
  assert.deepEqual(opened, [])
})

test('window.open on a foreign https site opens in the browser, not in a shell window', () => {
  const { contents, opened } = setup()
  assert.deepEqual(contents.windowOpenHandler({ url: 'https://example.com/x' }), {
    action: 'deny',
  })
  assert.deepEqual(opened, ['https://example.com/x'])
})

test('the batch-print blob preview opens; a foreign blob does not', () => {
  const { contents, opened } = setup()
  assert.deepEqual(contents.windowOpenHandler({ url: `blob:${APP}/6f1d2c3b` }), {
    action: 'allow',
  })
  assert.deepEqual(contents.windowOpenHandler({ url: 'blob:https://attacker.example/6f1d' }), {
    action: 'deny',
  })
  assert.deepEqual(opened, [])
})

test('will-navigate keeps the notebook on its own origin', () => {
  const { contents, opened } = setup()

  const inside = navigationEvent()
  contents.emit('will-navigate', inside, `${APP}/notes/42`)
  assert.equal(inside.defaultPrevented, false)

  const outside = navigationEvent()
  contents.emit('will-navigate', outside, 'https://attacker.example/')
  assert.equal(outside.defaultPrevented, true)
  assert.deepEqual(opened, ['https://attacker.example/'])

  const suffix = navigationEvent()
  contents.emit('will-navigate', suffix, `${APP}.attacker.example/`)
  assert.equal(suffix.defaultPrevented, true)
  assert.deepEqual(opened.at(-1), `${APP}.attacker.example/`)

  const downgrade = navigationEvent()
  contents.emit('will-navigate', downgrade, `http://${APP.replace('https://', '')}/`)
  assert.equal(downgrade.defaultPrevented, true)

  const file = navigationEvent()
  contents.emit('will-navigate', file, 'file:///C:/Windows/System32/calc.exe')
  assert.equal(file.defaultPrevented, true)
  assert.deepEqual(opened, [
    'https://attacker.example/',
    `${APP}.attacker.example/`,
    `http://${APP.replace('https://', '')}/`,
  ])
})

test('will-redirect blocks a foreign top-level redirect only', () => {
  const { contents, opened } = setup()

  const foreign = navigationEvent()
  contents.emit('will-redirect', foreign, 'https://attacker.example/login', false, true)
  assert.equal(foreign.defaultPrevented, true)
  assert.deepEqual(opened, ['https://attacker.example/login'])

  const same = navigationEvent()
  contents.emit('will-redirect', same, `${APP}/notes`, false, true)
  assert.equal(same.defaultPrevented, false)

  const frame = navigationEvent()
  contents.emit('will-redirect', frame, 'https://cdn.example/app.js', false, false)
  assert.equal(frame.defaultPrevented, false)
  assert.deepEqual(opened, ['https://attacker.example/login'])
})

test('a window.open child inherits the same guard', () => {
  const { contents, opened } = setup()
  assert.deepEqual(contents.windowOpenHandler({ url: `${APP}/?open=abc` }), { action: 'allow' })

  const child = new FakeContents()
  contents.emit('did-create-window', { webContents: child })
  assert.equal(typeof child.windowOpenHandler, 'function')

  assert.deepEqual(child.windowOpenHandler({ url: `https://attacker.example/` }), {
    action: 'deny',
  })
  const event = navigationEvent()
  child.emit('will-navigate', event, 'https://attacker.example/')
  assert.equal(event.defaultPrevented, true)
  assert.deepEqual(opened, ['https://attacker.example/', 'https://attacker.example/'])
})

test('a missing URL handler is swallowed instead of crashing the main process', async () => {
  const guard = createUrlGuard(APP, { allowLocalDev: false })
  const calls = []
  const shell = {
    openExternal(url) {
      calls.push(url)
      return Promise.reject(new Error('no handler registered'))
    },
  }
  const openExternal = createExternalOpener(guard, shell)

  openExternal('https://example.com/x')
  openExternal('mailto:destek@example.com')
  openExternal('file:///C:/Windows/System32/calc.exe')
  openExternal('ms-settings:privacy')
  openExternal('not a url')
  assert.deepEqual(calls, ['https://example.com/x', 'mailto:destek@example.com'])

  // An unhandled rejection here would fail this test process.
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls.length, 2)
})
