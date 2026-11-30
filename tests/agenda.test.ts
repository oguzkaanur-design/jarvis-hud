import { describe, expect, test } from 'bun:test'
import {
  parseAgendaIcs,
  validateCalendarUrl,
} from '../src/worker/agenda'

const ics = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Jarvis test//TR',
  'X-WR-CALNAME:İş Takvimi',
  'BEGIN:VEVENT',
  'UID:standup',
  'DTSTAMP:20261129T070000Z',
  'DTSTART:20261129T100000Z',
  'DTEND:20261129T110000Z',
  'SUMMARY:Haftalık standup',
  'LOCATION:Toplantı odası',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:tatil',
  'DTSTAMP:20261129T070000Z',
  'DTSTART;VALUE=DATE:20261129',
  'DTEND;VALUE=DATE:20261130',
  'SUMMARY:Tatil',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:iptal',
  'DTSTAMP:20261129T070000Z',
  'DTSTART:20261129T130000Z',
  'DTEND:20261129T140000Z',
  'STATUS:CANCELLED',
  'SUMMARY:İptal edilen',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:tekrar',
  'DTSTAMP:20261129T070000Z',
  'DTSTART:20261127T090000Z',
  'DTEND:20261127T093000Z',
  'RRULE:FREQ=DAILY;COUNT=5',
  'SUMMARY:Günlük kontrol',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')

describe('today agenda', () => {
  test('parses timed, all-day, cancelled and recurring events for one day', () => {
    const result = parseAgendaIcs(ics, '2026-11-29', 'UTC')
    expect(result.calendarName).toBe('İş Takvimi')
    expect(result.events.map((event) => event.title)).toEqual([
      'Tatil',
      'Günlük kontrol',
      'Haftalık standup',
    ])
    const standup = result.events.find((event) => event.title === 'Haftalık standup')
    expect(standup).toMatchObject({
      start: '10:00',
      end: '11:00',
      allDay: false,
      location: 'Toplantı odası',
    })
    expect(result.events.find((event) => event.title === 'Tatil')?.allDay).toBe(
      true,
    )
    expect(
      result.events.find((event) => event.title === 'Günlük kontrol')?.start,
    ).toBe('09:00')
    expect(result.events.some((event) => event.title === 'İptal edilen')).toBe(
      false,
    )
  })

  test('uses moved recurrence exceptions and drops cancelled occurrences', () => {
    const recurring = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Jarvis test//TR',
      'BEGIN:VEVENT',
      'UID:repeat',
      'DTSTAMP:20261129T070000Z',
      'DTSTART:20261127T090000Z',
      'DTEND:20261127T093000Z',
      'RRULE:FREQ=DAILY;COUNT=5',
      'SUMMARY:Günlük kontrol',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:repeat',
      'DTSTAMP:20261129T070000Z',
      'RECURRENCE-ID:20261129T090000Z',
      'DTSTART:20261129T100000Z',
      'DTEND:20261129T103000Z',
      'SUMMARY:Günlük kontrol (taşındı)',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:repeat',
      'DTSTAMP:20261129T070000Z',
      'RECURRENCE-ID:20261130T090000Z',
      'DTSTART:20261130T090000Z',
      'DTEND:20261130T093000Z',
      'STATUS:CANCELLED',
      'SUMMARY:Günlük kontrol',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const moved = parseAgendaIcs(recurring, '2026-11-29', 'UTC')
    expect(moved.events).toHaveLength(1)
    expect(moved.events[0]).toMatchObject({
      title: 'Günlük kontrol (taşındı)',
      start: '10:00',
      end: '10:30',
    })
    expect(parseAgendaIcs(recurring, '2026-11-30', 'UTC').events).toHaveLength(
      0,
    )
  })

  test('accepts only HTTPS Google and Outlook calendar URLs', () => {
    expect(
      validateCalendarUrl(
        'https://calendar.google.com/calendar/ical/abc/basic.ics',
      )?.source,
    ).toBe('google')
    expect(
      validateCalendarUrl(
        'https://outlook.office365.com/owa/calendar/abc/calendar.ics',
      )?.source,
    ).toBe('outlook')
    expect(
      validateCalendarUrl('https://outlook.live.com/owa/calendar/abc/calendar.ics')
        ?.source,
    ).toBe('outlook')
    expect(
      validateCalendarUrl('http://calendar.google.com/calendar/ical/abc/basic.ics'),
    ).toBeNull()
    expect(
      validateCalendarUrl('https://example.com/calendar.ics'),
    ).toBeNull()
    expect(
      validateCalendarUrl('https://user:pass@calendar.google.com/calendar.ics'),
    ).toBeNull()
  })
})
