import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The uploader accepts dedicated public output, without metadata/source maps.
function clean(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.name.startsWith('.') || entry.name.endsWith('.map'))
      rmSync(path, { recursive: true, force: true })
    else if (entry.isDirectory()) clean(path)
  }
}

// Vite marks the worker bundle with a sourceMappingURL comment even when it
// writes no map, and the maps are dropped above. A dangling reference makes
// `wrangler deploy` refuse the bundle, so the comments go too.
function stripSourceMapComments(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) stripSourceMapComments(path)
    else if (entry.name.endsWith('.js')) {
      const source = readFileSync(path, 'utf8')
      const stripped = source.replace(/^\/\/# sourceMappingURL=.*$/gm, '')
      if (stripped !== source) writeFileSync(path, stripped)
    }
  }
}

// A URL pathname starts with /C:/... on Windows, which Node then reads as a
// relative path and prefixes with the drive again.
/**
 * Sideload APKs ship with the site so a phone installs one with a single tap
 * (`/Murekkep-<sürüm>.apk`). They are build output, not source: `artifacts/` is
 * git-ignored, nothing is committed, and a checkout without artifacts simply
 * publishes without them.
 */
function publishApks(dist) {
  const artifacts = fileURLToPath(new URL('../artifacts', import.meta.url))
  const target = join(dist, 'client')
  let apks = []
  try {
    apks = readdirSync(artifacts).filter((name) => name.endsWith('.apk'))
  } catch {
    return apks
  }
  if (apks.length === 0) return apks
  mkdirSync(target, { recursive: true })
  for (const name of apks)
    copyFileSync(join(artifacts, name), join(target, name))

  // The site links the current build without hardcoding a version: the page
  // reads this index and falls back to a constant when it is missing.
  const notes = apks
    .filter((name) => /^Murekkep-\d+\.\d+\.\d+\.apk$/.test(name))
    .sort((a, b) =>
      b.localeCompare(a, 'en', { numeric: true }),
    )[0]
  writeFileSync(
    join(target, 'apk-index.json'),
    `${JSON.stringify({ notes: notes ?? null }, null, 2)}\n`,
  )
  return apks
}

const dist = fileURLToPath(new URL('../dist', import.meta.url))
clean(dist)
stripSourceMapComments(dist)
const apks = publishApks(dist)
if (apks.length > 0) console.log(`APK'lar yayına eklendi: ${apks.join(', ')}`)

