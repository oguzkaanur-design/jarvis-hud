import type { Attachment, Note } from '../shared/types'

function sizeLabel(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

export function noteToText(note: Note, attachments: Attachment[] = []): string {
  const title = note.title.trim() || 'Başlıksız not'
  const lines: string[] = [title, '─'.repeat(Math.min(title.length, 48)), '']
  lines.push(new Date(note.createdAt).toLocaleString('tr-TR'))
  if (note.folder) lines.push(`Defter: ${note.folder}`)
  if (note.tags.length)
    lines.push(`Etiketler: ${note.tags.map((tag) => `#${tag}`).join(' ')}`)
  lines.push('')
  const body = note.body
    .replace(/\{color:#[0-9a-fA-F]{3,8}\}/g, '')
    .replace(/\{\/color\}/g, '')
    .replace(/\{size:[0-9.]+\}/g, '')
    .replace(/\{\/size\}/g, '')
    .replace(/\{font:[a-z][a-z0-9-]*\}|\{\/font\}/g, '')
    .replace(/\{u\}|\{\/u\}/g, '')
    .trim()
  lines.push(body || '(metin yok)')
  if (note.ink.length) {
    lines.push('')
    lines.push(
      `[Bu notta ${note.ink.length} el yazısı çizimi var; uygulamada görüntülenebilir.]`,
    )
  }
  if (attachments.length) {
    lines.push('', 'Ekler:')
    for (const attachment of attachments)
      lines.push(`- ${attachment.name} (${sizeLabel(attachment.size)})`)
  }
  return `${lines.join('\n').trim()}\n`
}

export function noteToMarkdown(note: Note): string {
  const title = note.title.trim() || 'Başlıksız not'
  const lines = [`# ${title}`, '']
  if (note.folder) lines.push(`> Defter: ${note.folder}`)
  if (note.tags.length)
    lines.push(`> Etiketler: ${note.tags.map((tag) => `#${tag}`).join(' ')}`)
  if (note.folder || note.tags.length) lines.push('')
  lines.push(note.body.trim())
  return `${lines.join('\n').trim()}\n`
}

type NativeBridge = {
  saveFile: (name: string, mime: string, base64: string) => string
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

export function downloadBlob(filename: string, blob: Blob): void {
  const bridge = (window as unknown as { MurekkepNative?: NativeBridge })
    .MurekkepNative
  if (bridge) {
    // Android kabuğunda blob indirmesi yok: dosyayı native tarafa verip
    // İndirilenler klasörüne kaydettiriyoruz (PDF, TXT, yedek…).
    void blob
      .arrayBuffer()
      .then((buffer) => {
        bridge.saveFile(
          filename,
          blob.type || 'application/octet-stream',
          bytesToBase64(new Uint8Array(buffer)),
        )
      })
      .catch(() => undefined)
    return
  }
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadText(filename: string, text: string): void {
  downloadBlob(filename, new Blob([text], { type: 'text/plain;charset=utf-8' }))
}

export function downloadJson(filename: string, value: unknown): void {
  downloadBlob(
    filename,
    new Blob([JSON.stringify(value, null, 2)], {
      type: 'application/json;charset=utf-8',
    }),
  )
}

/** Date-stamped file names keep repeated exports from overwriting anything. */
export function stampFilename(prefix: string, extension: string): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${prefix}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.${extension}`
}

export function downloadAttachment(attachment: Attachment): void {
  const anchor = document.createElement('a')
  anchor.href = `/api/files/${encodeURIComponent(attachment.id)}`
  anchor.download = attachment.name
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
}

export function safeFilename(note: Note, extension: string): string {
  const base = (note.title.trim() || 'not')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .trim()
    .slice(0, 60)
  return `${base || 'not'}.${extension}`
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export async function shareNote(
  note: Note,
  text: string,
): Promise<'shared' | 'copied' | 'failed'> {
  const title = note.title.trim() || 'Mürekkep notu'
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text })
      return 'shared'
    } catch {
      // The user cancelled or the browser refused; fall back to the clipboard.
    }
  }
  return (await copyText(text)) ? 'copied' : 'failed'
}

export function requestPrint(): void {
  window.setTimeout(() => window.print(), 60)
}
