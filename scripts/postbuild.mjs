import {
  copyFileSync,
  existsSync,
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

/**
 * Sideload APKs ship with the site so a phone installs one with a single tap
 * (`/Murekkep-<sürüm>.apk`). Released APKs are committed under `public/` so a
 * clean checkout publishes them; `artifacts/` holds the newest local build and
 * must be byte-identical to a committed APK of the same name. The index is
 * generated from whichever are present.
 */
function apkNames(dir) {
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.apk'))
  } catch {
    return []
  }
}

function publishApks(dist) {
  const artifacts = fileURLToPath(new URL('../artifacts', import.meta.url))
  const shipped = fileURLToPath(new URL('../public', import.meta.url))
  const target = join(dist, 'client')
  const apks = [...new Set([...apkNames(artifacts), ...apkNames(shipped)])]
  if (apks.length === 0) return apks

  // A hardcoded fallback is used when the index is missing, so a release that
  // forgets to ship it must fail the build rather than 404 on a clean deploy.
  const links = readFileSync(
    fileURLToPath(new URL('../src/client/InstallLinks.tsx', import.meta.url)),
    'utf8',
  )
  const fallback = links.match(/NOTES_APK_FALLBACK = '\/([^']+\.apk)'/)?.[1]
  if (!fallback)
    throw new Error('NOTES_APK_FALLBACK could not be read from InstallLinks.tsx.')
  if (!apks.includes(fallback))
    throw new Error(
      `InstallLinks fallback /${fallback} is not among the published APKs (${apks.join(', ')}).`,
    )
  mkdirSync(target, { recursive: true })
  for (const name of apks) {
    const fresh = join(artifacts, name)
    const committed = join(shipped, name)
    // A clean checkout has only `public/`, so an APK that exists solely in
    // `artifacts/` would vanish from a fresh deploy while this index and the
    // page still link to it.
    if (!existsSync(committed))
      throw new Error(
        `artifacts/${name} is not committed under public/${name}; commit the new build before shipping it.`,
      )
    if (
      existsSync(fresh) &&
      !readFileSync(fresh).equals(readFileSync(committed))
    )
      throw new Error(
        `artifacts/${name} does not match a committed public/${name}; commit the new build first.`,
      )
    copyFileSync(existsSync(fresh) ? fresh : committed, join(target, name))
  }

  // The site links the current build without hardcoding a version: the page
  // reads this index and falls back to a constant when it is missing. Every
  // candidate is committed under `public/` by the guard above, so the newest
  // name in this index survives a clean deploy.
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

