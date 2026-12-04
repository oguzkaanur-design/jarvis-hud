'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')

const { createUrlGuard, isLoopbackHostname, parseUrl } = require('../url-guard.cjs')

const APP = 'https://murekkep-2lpe3f-preview.freebuff.page'

/** The production policy: packaged shell, no development exception. */
const app = createUrlGuard(APP, { allowLocalDev: false })

test('1. the real app origin is accepted', () => {
  assert.equal(app.isAppUrl(APP), true)
  assert.equal(app.isAppUrl(`${APP}/`), true)
  assert.equal(app.origin, APP)
  assert.equal(app.isAppWindowUrl(APP), true)
})

test('2. paths, queries and fragments under the real origin are accepted', () => {
  assert.equal(app.isAppUrl(`${APP}/notes/42`), true)
  assert.equal(app.isAppUrl(`${APP}/?capture=1`), true)
  assert.equal(app.isAppUrl(`${APP}/?open=abc12345&sticky=1#note`), true)
  assert.equal(app.isAppUrl(`${APP}/api/files/8f2c`), true)
})

test('3. a look-alike host with the app domain as its prefix is rejected', () => {
  assert.equal(app.isAppUrl(`${APP}.attacker.example`), false)
  assert.equal(app.isAppUrl(`${APP}.attacker.example/`), false)
  assert.equal(app.isAppUrl(`${APP}.attacker.example/?capture=1`), false)
  assert.equal(app.isAppUrl(`${APP}.attacker.example/notes`), false)
  // The old startsWith() check accepted all of the above.
  assert.equal(`${APP}.attacker.example`.startsWith(APP), true)
})

test('3b. other look-alike shapes are rejected', () => {
  assert.equal(app.isAppUrl('https://attacker.example/murekkep-2lpe3f-preview.freebuff.page'), false)
  assert.equal(app.isAppUrl(`https://evil.${APP.replace('https://', '')}`), false)
  assert.equal(app.isAppUrl(`https://murekkep-2lpe3f-preview.freebuff.page:8443/`), false)
  // Userinfo cannot be used to smuggle a foreign host past the host check.
  assert.equal(app.isAppUrl(`https://${APP.replace('https://', '')}@attacker.example/`), false)
  assert.equal(app.isAppUrl(`https://user:pass@murekkep-2lpe3f-preview.freebuff.page/`), false)
})

test('4. a different protocol on the same host is rejected', () => {
  const host = APP.replace('https://', '')
  assert.equal(app.isAppUrl(`http://${host}/`), false)
  assert.equal(app.isAppUrl(`http://${host}/?capture=1`), false)
  assert.equal(app.isAppUrl(`file:///C:/Windows/System32/calc.exe`), false)
  assert.equal(app.isAppUrl(`javascript:alert(document.cookie)`), false)
  assert.equal(app.isAppUrl(`data:text/html,<h1>hi</h1>`), false)
})

test('5. another https site is not app content and goes to the browser', () => {
  const other = 'https://github.com/oguzkaanur-design/jarvis-hud'
  assert.equal(app.isAppUrl(other), false)
  assert.equal(app.isAppWindowUrl(other), false)
  assert.equal(app.externalTarget(other), other)

  assert.equal(app.externalTarget('https://example.com/a?b=1#c'), 'https://example.com/a?b=1#c')
  assert.equal(app.externalTarget('http://example.com/'), 'http://example.com/')
  assert.equal(app.externalTarget('mailto:destek@example.com'), 'mailto:destek@example.com')
})

test('5b. non-web protocols never reach the operating system', () => {
  assert.equal(app.externalTarget('file:///C:/Windows/System32/calc.exe'), null)
  assert.equal(app.externalTarget('ms-settings:privacy'), null)
  assert.equal(app.externalTarget('javascript:alert(1)'), null)
  assert.equal(app.externalTarget('smb://attacker.example/share'), null)
  assert.equal(app.externalTarget('not a url'), null)
})

test('6. unparsable input is rejected instead of throwing', () => {
  for (const value of ['', '   ', 'not a url', 'https://', '//attacker.example', null, undefined, 42, {}, []]) {
    assert.equal(app.isAppUrl(value), false, `isAppUrl(${JSON.stringify(value)})`)
    assert.equal(app.isAppWindowUrl(value), false, `isAppWindowUrl(${JSON.stringify(value)})`)
    assert.equal(app.externalTarget(value), null, `externalTarget(${JSON.stringify(value)})`)
  }
  assert.equal(parseUrl('not a url'), null)
})

test('7. the batch-print blob preview stays allowed, plain navigation does not', () => {
  const blob = `blob:${APP}/6f1d2c3b-0000-4000-8000-000000000000`
  assert.equal(app.isAppWindowUrl(blob), true)
  // A blob page is never a top-level navigation target of the notebook.
  assert.equal(app.isAppUrl(blob), false)
  assert.equal(app.isAppWindowUrl(`blob:https://attacker.example/6f1d`), false)
})

test('8. localhost is accepted only when development is explicitly allowed', () => {
  const dev = createUrlGuard('http://localhost:8090', { allowLocalDev: true })
  assert.equal(dev.origin, 'http://localhost:8090')
  assert.equal(dev.isAppUrl('http://localhost:8090/?app=notes'), true)
  assert.equal(dev.isAppUrl('http://localhost:9090/?app=notes'), false)
  assert.equal(dev.isAppUrl('http://localhost:8090.attacker.example/'), false)

  assert.throws(() => createUrlGuard('http://localhost:8090'), /localhost/)
  assert.throws(
    () => createUrlGuard('http://localhost:8090', { allowLocalDev: false }),
    /localhost/,
  )
  // A loopback-looking name is not loopback once a suffix is appended.
  assert.throws(
    () => createUrlGuard('http://localhost.attacker.example:8090', { allowLocalDev: true }),
    /localhost/,
  )
  // Plain http to a LAN address is not a development exception either.
  assert.throws(
    () => createUrlGuard('http://192.168.1.20:8090', { allowLocalDev: true }),
    /localhost/,
  )
  assert.equal(isLoopbackHostname('127.0.0.1'), true)
  assert.equal(isLoopbackHostname('[::1]'), true)
  assert.equal(isLoopbackHostname('localhost.attacker.example'), false)
})

test('9. an invalid or unsafe MUREKKEP_URL refuses to start', () => {
  assert.throws(() => createUrlGuard(''), TypeError)
  assert.throws(() => createUrlGuard('not a url'), TypeError)
  assert.throws(() => createUrlGuard('file:///C:/Murekkep/index.html'), TypeError)
  assert.throws(() => createUrlGuard('javascript:alert(1)'), TypeError)
  assert.throws(() => createUrlGuard(`https://user:pass@example.com/`), TypeError)
})

test('10. a custom MUREKKEP_URL gets its own origin and stays just as strict', () => {
  const custom = createUrlGuard('https://notes.example.com/', { allowLocalDev: false })
  assert.equal(custom.origin, 'https://notes.example.com')
  assert.equal(custom.isAppUrl('https://notes.example.com/?app=notes'), true)
  assert.equal(custom.isAppUrl(APP), false)
  assert.equal(custom.isAppUrl('https://notes.example.com.attacker.example/'), false)
})

test('11. a trailing slash in APP_URL neither widens nor breaks the policy', () => {
  const slashed = createUrlGuard(`${APP}/`, { allowLocalDev: false })
  assert.equal(slashed.origin, APP)
  assert.equal(slashed.isAppUrl(APP), true)
  assert.equal(slashed.isAppUrl(`${APP}/notes`), true)
  assert.equal(slashed.isAppUrl(`${APP}.attacker.example`), false)
})
