import { useCallback, useEffect, useRef, useState } from 'react'
import type { WeatherForecast } from '../shared/types'
import type { City } from './cities'

export type WeatherLook = {
  label: string
  glyph: string
  tone: 'clear' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm'
}

/** WMO weather codes, with the granularity Samsung-style rows need. */
export function weatherLook(code: number, isDay = true): WeatherLook {
  if (code === 0)
    return {
      label: isDay ? 'Açık' : 'Açık gece',
      glyph: isDay ? '☀' : '☾',
      tone: 'clear',
    }
  if (code === 1)
    return {
      label: 'Çoğunlukla açık',
      glyph: isDay ? '☀' : '☾',
      tone: 'clear',
    }
  if (code === 2) return { label: 'Parçalı bulutlu', glyph: '⛅', tone: 'cloud' }
  if (code === 3) return { label: 'Kapalı', glyph: '☁', tone: 'cloud' }
  if (code === 45 || code === 48)
    return { label: 'Sisli', glyph: '≋', tone: 'fog' }
  if (code >= 51 && code <= 57)
    return { label: 'Çisenti', glyph: '☂', tone: 'rain' }
  if (code >= 61 && code <= 67)
    return {
      label: code >= 66 ? 'Dondurucu yağmur' : 'Yağmurlu',
      glyph: '☂',
      tone: 'rain',
    }
  if (code >= 71 && code <= 77)
    return { label: 'Karlı', glyph: '❄', tone: 'snow' }
  if (code >= 80 && code <= 82)
    return { label: 'Sağanak', glyph: '☔', tone: 'rain' }
  if (code === 85 || code === 86)
    return { label: 'Kar sağanağı', glyph: '❄', tone: 'snow' }
  if (code >= 95)
    return {
      label: code >= 96 ? 'Dolulu fırtına' : 'Fırtına',
      glyph: '⚡',
      tone: 'storm',
    }
  return { label: 'Değişken', glyph: '◌', tone: 'cloud' }
}

export const rounded = (value: number) => Math.round(value)

export function weekdayShort(date: string, tz: string): string {
  return new Intl.DateTimeFormat('tr-TR', {
    weekday: 'short',
    timeZone: tz,
  }).format(new Date(`${date}T12:00:00Z`))
}

export function dayAndMonth(date: string, tz: string): string {
  return new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'short',
    timeZone: tz,
  }).format(new Date(`${date}T12:00:00Z`))
}

/** Open-Meteo returns local wall-clock timestamps without an offset. */
export function timeText(value: string): string {
  return value.slice(11, 16)
}

export function clockLabel(value: number, tz: string): string {
  return new Intl.DateTimeFormat('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: tz,
  }).format(new Date(value))
}

export function useWeather(city: City): {
  data: WeatherForecast | null
  failed: boolean
  refreshing: boolean
  refresh: () => void
} {
  const [data, setData] = useState<WeatherForecast | null>(null)
  const [failed, setFailed] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const requestRef = useRef(0)

  const run = useCallback(
    async (initial: boolean) => {
      const request = ++requestRef.current
      if (initial) {
        setData(null)
        setFailed(false)
      } else {
        setRefreshing(true)
      }

      const query = new URLSearchParams({
        lat: String(city.lat),
        lon: String(city.lon),
        tz: city.tz,
      })
      // A manual refresh must reach the network instead of the 10 minute HTTP cache.
      if (!initial) query.set('refresh', String(Date.now()))

      try {
        const response = await fetch(`/api/weather?${query.toString()}`, {
          headers: { accept: 'application/json' },
          cache: initial ? 'default' : 'no-store',
        })
        const json = response.ok ? await response.json() : null
        if (request !== requestRef.current) return
        if (!json?.current || !Array.isArray(json.daily)) {
          setFailed(true)
          return
        }
        setData(json as WeatherForecast)
        setFailed(false)
      } catch {
        if (request === requestRef.current) setFailed(true)
      } finally {
        if (request === requestRef.current) setRefreshing(false)
      }
    },
    [city.lat, city.lon, city.tz],
  )

  useEffect(() => {
    void run(true)
    const timer = window.setInterval(() => void run(false), 15 * 60 * 1000)
    return () => {
      requestRef.current += 1
      window.clearInterval(timer)
    }
  }, [run])

  const refresh = useCallback(() => {
    void run(false)
  }, [run])

  return { data, failed, refreshing, refresh }
}
