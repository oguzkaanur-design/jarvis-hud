import { useEffect, useState } from 'react'

/**
 * One-tap install links for the two phone apps. Nothing lives in the
 * repository: the notes APK ships with the site (postbuild copies
 * `artifacts/*.apk` into `dist/client` and writes `apk-index.json`), and the
 * shopping app's newest APK is read from its GitHub release. Both are plain
 * anchors, so a phone downloads the file and opens the installer.
 */
// Read only when /apk-index.json fails. It has to name a file that stays in
// public/ forever: the worker answers unknown *.apk paths with 404, not the SPA.
const NOTES_APK_FALLBACK = '/Murekkep-2.4.0.apk'
const KORB_APK_FALLBACK =
  'https://github.com/oguzkaanur-design/shoppingappdeneme/releases/download/v3.11/Korb-3.11-v27.apk'
const KORB_LATEST_API =
  'https://api.github.com/repos/oguzkaanur-design/shoppingappdeneme/releases/latest'

type Index = { notes?: string | null }
type Release = { assets?: { name: string; browser_download_url: string }[] }

export function InstallLinks({ compact = false }: { compact?: boolean }) {
  const [notes, setNotes] = useState(NOTES_APK_FALLBACK)
  const [korb, setKorb] = useState(KORB_APK_FALLBACK)

  useEffect(() => {
    let live = true

    void fetch('/apk-index.json')
      .then((response) => (response.ok ? (response.json() as Promise<Index>) : null))
      .then((index) => {
        if (live && index?.notes) setNotes(`/${index.notes}`)
      })
      .catch(() => undefined)

    void fetch(KORB_LATEST_API)
      .then((response) => (response.ok ? (response.json() as Promise<Release>) : null))
      .then((release) => {
        const apk = release?.assets?.find((asset) => asset.name.endsWith('.apk'))
        if (live && apk) setKorb(apk.browser_download_url)
      })
      .catch(() => undefined)

    return () => {
      live = false
    }
  }, [])

  return (
    <div
      className={compact ? 'install install--compact' : 'install'}
      aria-label="Telefona kur"
    >
      <span className="install__label">Telefona kur</span>
      <a className="install__link" href={notes} download>
        Mürekkep <small>notlar</small>
      </a>
      <a className="install__link" href={korb}>
        Korb <small>alışveriş</small>
      </a>
    </div>
  )
}
