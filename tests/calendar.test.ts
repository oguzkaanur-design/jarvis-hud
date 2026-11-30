import { describe, expect, test } from 'bun:test'
import {
  buildCalendarIcs,
  calendarToken,
  verifyCalendarToken,
  type CalendarNote,
} from '../src/worker/calendar'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'

const note = (body: string): CalendarNote => ({
  id: 'note_12345678',
  title: 'Alışveriş',
  body,
  folder: 'Ev',
  tags: ['market'],
})

describe('task calendar feed', () => {
  test('exports only open dated tasks as local 09:00 events', () => {
    const ics = buildCalendarIcs(
      [
        note(
          [
            '- [ ] Süt al @2026-12-01',
            '- [x] Bitmiş iş @2026-12-02',
            '- [ ] Tarihsiz görev',
            '- [ ] Rapor; sunum, hazırla @01.12.2026',
          ].join('\n'),
        ),
      ],
      'https://jarvis.test',
      Date.UTC(2026, 10, 29, 12),
    )

    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain('VERSION:2.0')
    expect(ics).toContain('DTSTART:20261201T090000')
    expect(ics).toContain('DTEND:20261201T091500')
    expect(ics).toContain('SUMMARY:Süt al')
    expect(ics).toContain('SUMMARY:Rapor\\; sunum\\, hazırla')
    expect(ics).toContain('TRIGGER:-PT0M')
    expect(ics).toContain('URL:https://jarvis.test/?open=note_12345678')
    expect(ics).not.toContain('Bitmiş iş')
    expect(ics).not.toContain('Tarihsiz görev')
    expect(ics).toContain('END:VCALENDAR')
  })

  test('an account with no dated tasks still gets a valid calendar', () => {
    const ics = buildCalendarIcs(
      [note('- [ ] tarihsiz')],
      'https://jarvis.test',
    )
    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).not.toContain('BEGIN:VEVENT')
    expect(ics.endsWith('\r\n')).toBe(true)
  })

  test('the feed token round-trips and rejects a tampered signature', async () => {
    const env = {
      SUPABASE_URL: 'https://jarvis.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'publishable',
      SUPABASE_SECRET_KEY: 'secret-for-tests',
    } as unknown as Env
    const userId = '11111111-1111-4111-8111-111111111111'
    const token = await calendarToken(env, userId)
    expect(token).toBeTruthy()
    expect(await verifyCalendarToken(env, token!)).toBe(userId)
    expect(await verifyCalendarToken(env, `${token!}x`)).toBeNull()
  })

  test('calendar routes reject invalid feeds and unauthenticated links', async () => {
    const env = {
      SUPABASE_URL: 'https://jarvis.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'publishable',
      SUPABASE_SECRET_KEY: 'secret-for-tests',
    } as unknown as Env
    const app = createApp()
    const invalid = await app.request(
      'https://jarvis.test/api/calendar/nope.ics',
      {},
      env,
    )
    expect(invalid.status).toBe(404)
    const link = await app.request(
      'https://jarvis.test/api/calendar/link',
      {},
      env,
    )
    expect(link.status).toBe(401)
  })

  test('a signed feed returns the live note tasks as ICS', async () => {
    const env = {
      SUPABASE_URL: 'https://jarvis.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'publishable',
      SUPABASE_SECRET_KEY: 'secret-for-tests',
    } as unknown as Env
    const userId = '11111111-1111-4111-8111-111111111111'
    const token = await calendarToken(env, userId)
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      expect(String(input)).toContain('/rest/v1/notes?')
      return new Response(
        JSON.stringify([
          {
            id: 'note_12345678',
            title: 'Alışveriş',
            body: '- [ ] Süt al @2026-12-01',
            folder: 'Ev',
            tags: ['market'],
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch
    try {
      const response = await createApp().request(
        `https://jarvis.test/api/calendar/${token!}.ics`,
        {},
        env,
      )
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('text/calendar')
      const body = await response.text()
      expect(body).toContain('SUMMARY:Süt al')
      expect(body).toContain('DTSTART:20261201T090000')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
