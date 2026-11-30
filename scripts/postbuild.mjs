import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
const dist = fileURLToPath(new URL('../dist', import.meta.url))
clean(dist)
stripSourceMapComments(dist)
