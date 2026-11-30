import { readFileSync, writeFileSync } from 'node:fs'
import { supabaseKey, supabaseSecret, supabaseUrl } from './config'

/**
 * The Vite + Worker dev server reads its bindings from `.dev.vars`. This runs
 * before Playwright starts any server, because rewriting the file while a
 * server is up makes Vite restart mid-test. Only the Supabase keys are owned
 * here; anything else already in the file (GEMINI_API_KEY and friends) is kept.
 * `.dev.vars` is git-ignored.
 */
const desired: Record<string, string> = {
  SUPABASE_URL: supabaseUrl,
  SUPABASE_PUBLISHABLE_KEY: supabaseKey,
}
if (supabaseSecret) desired.SUPABASE_SECRET_KEY = supabaseSecret

let current = ''
try {
  current = readFileSync('.dev.vars', 'utf8')
} catch {
  // No file yet; it is created below.
}

const kept = current
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !(line.split('=')[0]?.trim() in desired))

const next = `${[...kept, ...Object.entries(desired).map(([name, value]) => `${name}=${value}`)].join('\n')}\n`

if (current === next) {
  console.log('.dev.vars zaten güncel.')
} else {
  writeFileSync('.dev.vars', next)
  console.log('.dev.vars yazıldı.')
}
