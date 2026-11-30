import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createApp } from '../src/worker/app'
import { FakeD1 } from './support/fakeD1'
import {
  ORIGIN,
  SUPABASE,
  USER,
  envFor,
  installFetch,
  json,
  request,
} from './support/routeHarness'

const ATTACHMENT_ID = 'attach-ocr-1'

let app: ReturnType<typeof createApp>
let db: FakeD1
let env: ReturnType<typeof envFor>
let restore: () => void
let calls: string[] = []
let geminiBody: { contents?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] }[] } | null = null
let groqForm: FormData | null = null

beforeEach(() => {
  app = createApp()
  db = new FakeD1()
  env = envFor(db)
  calls = []
  geminiBody = null
  groqForm = null
  restore = installFetch((url, init) => {
    calls.push(url)
    if (url.startsWith(`${SUPABASE}/rest/v1/attachments?`)) {
      const parsed = new URL(url)
      return json(
        parsed.searchParams.get('owner_sub') === `eq.${USER}`
          ? [{ id: ATTACHMENT_ID, name: 'fatura.png', mime: 'image/png' }]
          : [],
      )
    }
    if (url.includes('/storage/v1/object/sign/murekkep-files/')) {
      if (init?.method === 'POST')
        return json({
          signedURL: `/object/sign/murekkep-files/${ATTACHMENT_ID}?token=test`,
        })
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    }
    if (url.includes(':generateContent')) {
      geminiBody = JSON.parse(String(init?.body ?? '{}'))
      return json({
        candidates: [
          { content: { parts: [{ text: 'Fatura tutarı 42 TL' }] } },
        ],
      })
    }
    if (url.includes('/audio/transcriptions')) {
      groqForm = init?.body as FormData
      return json({ text: 'merhaba dünya' })
    }
    return json({ error: 'unexpected request' }, 404)
  })
})

afterEach(() => restore())

describe('POST /api/ai/ocr', () => {
  test('a request without a session never reaches Supabase or Gemini', async () => {
    const response = await app.request(
      `${ORIGIN}/api/ai/ocr`,
      request('/api/ai/ocr', {
        method: 'POST',
        token: '',
        body: { attachmentId: ATTACHMENT_ID },
      }),
      env,
    )

    expect(response.status).toBe(401)
    expect(calls).toEqual([])
  })

  test('reads the owner attachment and returns Gemini text', async () => {
    const response = await app.request(
      `${ORIGIN}/api/ai/ocr`,
      request('/api/ai/ocr', {
        method: 'POST',
        body: { attachmentId: ATTACHMENT_ID },
      }),
      env,
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      text: 'Fatura tutarı 42 TL',
      name: 'fatura.png',
    })
    const gemini = calls.find((url) => url.includes(':generateContent'))
    expect(gemini).toBeString()
    expect(geminiBody?.contents?.[0]?.parts?.[1]?.inlineData).toMatchObject({
      mimeType: 'image/png',
      data: 'AQID',
    })
    expect(db.created).toContain('ai_usage')
  })

  test('rejects an attachment that is not an image or PDF', async () => {
    restore()
    restore = installFetch((url) => {
      calls.push(url)
      if (url.startsWith(`${SUPABASE}/rest/v1/attachments?`))
        return json([
          { id: ATTACHMENT_ID, name: 'not.txt', mime: 'text/plain' },
        ])
      return json({ error: 'unexpected request' }, 404)
    })

    const response = await app.request(
      `${ORIGIN}/api/ai/ocr`,
      request('/api/ai/ocr', {
        method: 'POST',
        body: { attachmentId: ATTACHMENT_ID },
      }),
      env,
    )

    expect(response.status).toBe(400)
  })
})

describe('POST /api/ai/transcribe', () => {
  const audio = () =>
    new Blob([new Uint8Array(1_200)], { type: 'audio/webm' })

  test('a request without a session is refused', async () => {
    const form = new FormData()
    form.append('audio', audio(), 'voice.webm')
    const response = await app.request(
      `${ORIGIN}/api/ai/transcribe`,
      request('/api/ai/transcribe', { method: 'POST', token: '', form }),
      env,
    )

    expect(response.status).toBe(401)
    expect(calls).toEqual([])
  })

  test('forwards the recording to Whisper with Turkish language settings', async () => {
    const form = new FormData()
    form.append('audio', audio(), 'voice.webm')
    const response = await app.request(
      `${ORIGIN}/api/ai/transcribe`,
      request('/api/ai/transcribe', { method: 'POST', form }),
      env,
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      text: 'merhaba dünya',
      model: 'whisper-large-v3-turbo',
    })
    expect(db.created).toContain('ai_usage')
    const groq = calls.find((url) => url.includes('/audio/transcriptions'))
    expect(groq).toBeString()
    expect(groqForm?.get('model')).toBe('whisper-large-v3-turbo')
    expect(groqForm?.get('language')).toBe('tr')
    expect(groqForm?.get('file')).toBeInstanceOf(Blob)
  })

  test('a too-short recording is rejected before Groq is called', async () => {
    const form = new FormData()
    form.append('audio', new Blob([new Uint8Array(20)]), 'short.webm')
    const response = await app.request(
      `${ORIGIN}/api/ai/transcribe`,
      request('/api/ai/transcribe', { method: 'POST', form }),
      env,
    )

    expect(response.status).toBe(400)
    expect(calls.filter((url) => url.includes('/audio/transcriptions'))).toEqual([])
  })
})
