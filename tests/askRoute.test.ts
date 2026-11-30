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

let app: ReturnType<typeof createApp>
let db: FakeD1
let env: ReturnType<typeof envFor>
let restore: () => void
let calls: string[] = []

const notes = [
  {
    id: 'note-budget',
    title: 'Bütçe kararı',
    body: '<p>Geçen ay 42 bin TL bütçe ayırdık.</p>',
    updated_at: 1_700_000_000_000,
  },
  {
    id: 'note-kedi',
    title: 'Kedi',
    body: '<p>Veteriner randevusu.</p>',
    updated_at: 1_700_000_100_000,
  },
]

beforeEach(() => {
  app = createApp()
  db = new FakeD1()
  env = envFor(db)
  calls = []
  restore = installFetch((url, init) => {
    calls.push(url)
    if (url.startsWith(`${SUPABASE}/rest/v1/notes?`)) {
      const parsed = new URL(url)
      return json(
        parsed.searchParams.get('owner_sub') === `eq.${USER}` ? notes : [],
      )
    }
    if (url.includes(':batchEmbedContents')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        requests?: { taskType?: string }[]
      }
      return json({
        embeddings: (body.requests ?? []).map((item, index) => ({
          values:
            item.taskType === 'RETRIEVAL_QUERY'
              ? [1, 0]
              : index === 0
                ? [1, 0]
                : [0.2, 0.98],
        })),
      })
    }
    if (url.includes(':generateContent'))
      return json({
        candidates: [
          {
            content: {
              parts: [{ text: 'Bütçe kararın 42 bin TL. [1]' }],
            },
          },
        ],
      })
    return json({ error: 'unexpected request' }, 404)
  })
})

afterEach(() => restore())

describe('POST /api/ai/ask', () => {
  test('a request without a session never reads notes or calls Gemini', async () => {
    const response = await app.request(
      `${ORIGIN}/api/ai/ask`,
      request('/api/ai/ask', {
        method: 'POST',
        token: '',
        body: { question: 'Bütçe neydi?' },
      }),
      env,
    )

    expect(response.status).toBe(401)
    expect(calls).toEqual([])
    expect(db.created).toEqual([])
  })

  test('indexes notes in D1 and answers with clickable sources', async () => {
    const response = await app.request(
      `${ORIGIN}/api/ai/ask`,
      request('/api/ai/ask', {
        method: 'POST',
        body: { question: 'Bütçe neydi?' },
      }),
      env,
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      answer: string
      sources: { id: string; title: string }[]
      indexed: number
      total: number
    }
    expect(body.answer).toContain('42 bin TL')
    expect(body.sources.map((source) => source.id)).toContain('note-budget')
    expect(body.indexed).toBe(2)
    expect(body.total).toBe(2)
    expect(db.created).toContain('note_vectors')
    expect(db.created).toContain('ai_usage')
    expect(db.rows('note_vectors')).toHaveLength(2)
  })

  test('the second question reuses stored vectors instead of re-embedding', async () => {
    await app.request(
      `${ORIGIN}/api/ai/ask`,
      request('/api/ai/ask', {
        method: 'POST',
        body: { question: 'Bütçe neydi?' },
      }),
      env,
    )
    const firstIndexCalls = calls.filter((url) =>
      url.includes(':batchEmbedContents'),
    ).length

    const response = await app.request(
      `${ORIGIN}/api/ai/ask`,
      request('/api/ai/ask', {
        method: 'POST',
        body: { question: 'Bütçe yine neydi?' },
      }),
      env,
    )

    expect(response.status).toBe(200)
    const secondIndexCalls = calls.filter((url) =>
      url.includes(':batchEmbedContents'),
    ).length
    // One query embedding only; the notes were already indexed.
    expect(secondIndexCalls - firstIndexCalls).toBe(1)
  })

  test('a foreign origin is rejected before auth or D1 setup', async () => {
    const response = await app.request(
      `${ORIGIN}/api/ai/ask`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${USER}`,
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
          'Sec-Fetch-Site': 'same-origin',
        },
        body: JSON.stringify({ question: 'Bütçe?' }),
      },
      env,
    )

    expect(response.status).toBe(403)
    expect(db.created).toEqual([])
  })

  test('a question longer than the limit is rejected', async () => {
    const response = await app.request(
      `${ORIGIN}/api/ai/ask`,
      request('/api/ai/ask', {
        method: 'POST',
        body: { question: 'x'.repeat(501) },
      }),
      env,
    )

    expect(response.status).toBe(413)
  })
})
