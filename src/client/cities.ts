/**
 * Cities the HUD can follow: the weather widget, the clock, the calendar and
 * the "today" highlight all use the chosen entry, so changing city never needs
 * a code edit. Coordinates feed Open-Meteo, `tz` feeds Intl.
 */
export type City = {
  id: string
  name: string
  tz: string
  lat: number
  lon: number
}

export const CITIES: City[] = [
  { id: 'munich', name: 'München', tz: 'Europe/Berlin', lat: 48.1351, lon: 11.582 },
  { id: 'istanbul', name: 'İstanbul', tz: 'Europe/Istanbul', lat: 41.0082, lon: 28.9784 },
  { id: 'berlin', name: 'Berlin', tz: 'Europe/Berlin', lat: 52.52, lon: 13.405 },
  { id: 'london', name: 'Londra', tz: 'Europe/London', lat: 51.5074, lon: -0.1278 },
  { id: 'paris', name: 'Paris', tz: 'Europe/Paris', lat: 48.8566, lon: 2.3522 },
  { id: 'amsterdam', name: 'Amsterdam', tz: 'Europe/Amsterdam', lat: 52.3676, lon: 4.9041 },
  { id: 'vienna', name: 'Viyana', tz: 'Europe/Vienna', lat: 48.2082, lon: 16.3738 },
  { id: 'zurich', name: 'Zürih', tz: 'Europe/Zurich', lat: 47.3769, lon: 8.5417 },
  { id: 'rome', name: 'Roma', tz: 'Europe/Rome', lat: 41.9028, lon: 12.4964 },
  { id: 'madrid', name: 'Madrid', tz: 'Europe/Madrid', lat: 40.4168, lon: -3.7038 },
  { id: 'newyork', name: 'New York', tz: 'America/New_York', lat: 40.7128, lon: -74.006 },
  { id: 'dubai', name: 'Dubai', tz: 'Asia/Dubai', lat: 25.2048, lon: 55.2708 },
  { id: 'tokyo', name: 'Tokyo', tz: 'Asia/Tokyo', lat: 35.6762, lon: 139.6503 },
]

export const DEFAULT_CITY_ID = 'munich'

/** Unknown or old ids fall back to Munich, so prefs never break the HUD. */
export function cityById(id: string | null | undefined): City {
  return CITIES.find((city) => city.id === id) ?? CITIES[0]
}
