import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url))

/**
 * `/apk-index.json` normally names the newest APK, so the constant in the
 * component is only used when that fetch fails. A stale name there is a dead
 * install button: the worker serves unknown `*.apk` paths as 404 instead of
 * falling back to the SPA page.
 */
test('the notes APK fallback names a file the site actually ships', () => {
  const source = readFileSync(at('src/client/InstallLinks.tsx'), 'utf8')
  const fallback = /const NOTES_APK_FALLBACK = '([^']+)'/.exec(source)?.[1]
  expect(typeof fallback).toBe('string')
  expect(fallback!.startsWith('/')).toBe(true)
  expect(existsSync(at(`public${fallback!}`))).toBe(true)
})
