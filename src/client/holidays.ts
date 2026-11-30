/** Bavarian public holidays, including the movable Easter-based dates. */

export type BavarianHoliday = {
  key: string
  year: number
  month: number
  day: number
  /** Turkish label shown in the calendar. */
  name: string
  /** Official German name. */
  german: string
  /** A small visual cue used by the month grid and the day card. */
  emoji: string
  note?: string
}

const pad = (value: number) => String(value).padStart(2, '0')

export function calendarDayKey(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`
}

export function parseCalendarDayKey(key: string): {
  year: number
  month: number
  day: number
} {
  const [year, month, day] = key.split('-').map(Number)
  return { year, month, day }
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** Meeus/Jones/Butcher Gregorian Easter algorithm. */
function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return { month, day }
}

function addDays(
  year: number,
  month: number,
  day: number,
  offset: number,
): { year: number; month: number; day: number } {
  const date = new Date(Date.UTC(year, month - 1, day + offset))
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  }
}

const HOLIDAY_EMOJI: Record<string, string> = {
  Yılbaşı: '🎉',
  'Kutsal Üç Kral Günü': '👑',
  'Kutsal Cuma': '✝️',
  'Paskalya Pazartesi': '🐣',
  'Emek ve Dayanışma Günü': '🛠️',
  'İsa’nın Göğe Yükselişi': '☁️',
  'Pentikost Pazartesi': '🕊️',
  'İsa’nın Bedeni Bayramı': '⛪',
  'Augsburg Barış Festivali': '🎊',
  'Meryem Ana’nın Göğe Yükselişi': '🌼',
  'Almanya Birliği Günü': '🇩🇪',
  'Azizler Günü': '🕯️',
  'Noel Birinci Günü': '🎄',
  'Noel İkinci Günü': '🎁',
}

function holiday(
  year: number,
  month: number,
  day: number,
  name: string,
  german: string,
  note?: string,
): BavarianHoliday {
  return {
    key: calendarDayKey(year, month, day),
    year,
    month,
    day,
    name,
    german,
    emoji: HOLIDAY_EMOJI[name] ?? '📌',
    note,
  }
}

/**
 * Bavaria observes the nationwide German holidays plus Epiphany, Corpus
 * Christi, Assumption Day and All Saints' Day. Assumption Day applies in
 * municipalities with a Catholic majority; Augsburg also has its local Peace
 * Festival. The labels keep those qualifications visible.
 */
export function bavarianHolidays(year: number): BavarianHoliday[] {
  const easter = easterSunday(year)
  const goodFriday = addDays(year, easter.month, easter.day, -2)
  const easterMonday = addDays(year, easter.month, easter.day, 1)
  const ascension = addDays(year, easter.month, easter.day, 39)
  const whitMonday = addDays(year, easter.month, easter.day, 50)
  const corpusChristi = addDays(year, easter.month, easter.day, 60)

  return [
    holiday(year, 1, 1, 'Yılbaşı', 'Neujahrstag'),
    holiday(
      year,
      1,
      6,
      'Kutsal Üç Kral Günü',
      'Heilige Drei Könige',
      'Bavyera, Baden-Württemberg ve Saksonya-Anhalt’ta resmi tatildir.',
    ),
    holiday(year, goodFriday.month, goodFriday.day, 'Kutsal Cuma', 'Karfreitag'),
    holiday(
      year,
      easterMonday.month,
      easterMonday.day,
      'Paskalya Pazartesi',
      'Ostermontag',
    ),
    holiday(year, 5, 1, 'Emek ve Dayanışma Günü', 'Tag der Arbeit'),
    holiday(
      year,
      ascension.month,
      ascension.day,
      'İsa’nın Göğe Yükselişi',
      'Christi Himmelfahrt',
    ),
    holiday(
      year,
      whitMonday.month,
      whitMonday.day,
      'Pentikost Pazartesi',
      'Pfingstmontag',
    ),
    holiday(
      year,
      corpusChristi.month,
      corpusChristi.day,
      'İsa’nın Bedeni Bayramı',
      'Fronleichnam',
      'Bavyera’da resmi tatildir.',
    ),
    holiday(
      year,
      8,
      8,
      'Augsburg Barış Festivali',
      'Augsburger Friedensfest',
      'Yalnızca Augsburg şehrinde resmi tatildir.',
    ),
    holiday(
      year,
      8,
      15,
      'Meryem Ana’nın Göğe Yükselişi',
      'Mariä Himmelfahrt',
      'Bavyera’da Katolik nüfusun çoğunlukta olduğu belediyelerde resmi tatildir.',
    ),
    holiday(year, 10, 3, 'Almanya Birliği Günü', 'Tag der Deutschen Einheit'),
    holiday(
      year,
      11,
      1,
      'Azizler Günü',
      'Allerheiligen',
      'Bavyera’da resmi tatildir.',
    ),
    holiday(year, 12, 25, 'Noel Birinci Günü', '1. Weihnachtstag'),
    holiday(year, 12, 26, 'Noel İkinci Günü', '2. Weihnachtstag'),
  ]
}

export function bavarianHolidayMap(
  year: number,
): Record<string, BavarianHoliday> {
  return Object.fromEntries(bavarianHolidays(year).map((item) => [item.key, item]))
}

export function holidayMonthDay(
  year: number,
  month: number,
  day: number,
): BavarianHoliday | undefined {
  return bavarianHolidayMap(year)[calendarDayKey(year, month, day)]
}
