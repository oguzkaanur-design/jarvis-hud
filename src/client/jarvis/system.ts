import { useEffect, useState } from 'react'
import { desktop } from '../desktop'
import { nativeBridge } from '../native'

/** One reading of the machine the HUD is running on. */
export type SystemStats = {
  source: 'browser' | 'desktop' | 'android'
  cpuCores: number
  /** Percent, 0–100; only native shells can measure it. */
  cpuLoad: number | null
  ramUsed: number | null
  ramTotal: number | null
  diskUsed: number | null
  diskTotal: number | null
  battery: number | null
  charging: boolean | null
  /** Browser-only fallbacks, shown when the native numbers are missing. */
  heapUsed: number | null
  heapLimit: number | null
  storageUsed: number | null
  storageQuota: number | null
  online: boolean
  connection: string
}

type BatteryLike = {
  level: number
  charging: boolean
  addEventListener?: (name: string, listener: () => void) => void
  removeEventListener?: (name: string, listener: () => void) => void
}

type BridgeStats = {
  cpuCores?: number
  cpuLoad?: number
  ramTotal?: number
  ramFree?: number
  diskTotal?: number
  diskFree?: number
  battery?: number
  charging?: boolean
}

const round = (value: number | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null

function browserMemory(): { used: number; limit: number } | null {
  const memory = (
    performance as Performance & {
      memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number }
    }
  ).memory
  const used = Number(memory?.usedJSHeapSize)
  const limit = Number(memory?.jsHeapSizeLimit)
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return null
  return { used, limit }
}

async function browserBattery(): Promise<BatteryLike | null> {
  const getBattery = (
    navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }
  ).getBattery
  if (typeof getBattery !== 'function') return null
  try {
    return await getBattery.call(navigator)
  } catch {
    return null
  }
}

async function storage(): Promise<{ used: number; quota: number } | null> {
  try {
    const estimate = await navigator.storage?.estimate?.()
    if (!estimate?.quota || !estimate?.usage) return null
    return { used: estimate.usage, quota: estimate.quota }
  } catch {
    return null
  }
}

async function nativeStats(): Promise<{
  source: 'desktop' | 'android'
  stats: BridgeStats
} | null> {
  if (desktop?.systemStats) {
    try {
      return { source: 'desktop', stats: await desktop.systemStats() }
    } catch {
      // The shell can be older than this build; fall through to the browser.
    }
  }
  const raw = nativeBridge()?.systemStats?.()
  if (typeof raw === 'string' && raw) {
    try {
      return { source: 'android', stats: JSON.parse(raw) as BridgeStats }
    } catch {
      // A malformed bridge payload is the same as no bridge.
    }
  }
  return null
}

async function read(): Promise<SystemStats> {
  const [native, battery, quota] = await Promise.all([
    nativeStats(),
    browserBattery(),
    storage(),
  ])
  const memory = browserMemory()
  const stats = native?.stats ?? {}
  const ramTotal = round(stats.ramTotal) ?? null
  const ramFree = round(stats.ramFree) ?? null
  const diskTotal = round(stats.diskTotal) ?? null
  const diskFree = round(stats.diskFree) ?? null
  const connection = (
    navigator as Navigator & {
      connection?: { effectiveType?: string }
    }
  ).connection?.effectiveType

  return {
    source: native?.source ?? 'browser',
    cpuCores:
      round(stats.cpuCores) ??
      (typeof navigator.hardwareConcurrency === 'number'
        ? navigator.hardwareConcurrency
        : 0),
    cpuLoad:
      typeof stats.cpuLoad === 'number' && stats.cpuLoad >= 0
        ? Math.min(100, Math.round(stats.cpuLoad))
        : null,
    ramUsed:
      ramTotal !== null && ramFree !== null
        ? Math.max(0, ramTotal - ramFree)
        : null,
    ramTotal,
    diskUsed:
      diskTotal !== null && diskFree !== null
        ? Math.max(0, diskTotal - diskFree)
        : null,
    diskTotal,
    battery:
      typeof stats.battery === 'number'
        ? Math.round(stats.battery)
        : battery
          ? Math.round(battery.level * 100)
          : null,
    charging:
      typeof stats.charging === 'boolean'
        ? stats.charging
        : battery
          ? battery.charging
          : null,
    heapUsed: memory?.used ?? null,
    heapLimit: memory?.limit ?? null,
    storageUsed: quota?.used ?? null,
    storageQuota: quota?.quota ?? null,
    online: navigator.onLine,
    connection: connection ?? (navigator.onLine ? 'çevrimiçi' : 'çevrimdışı'),
  }
}

/** Polls the shell bridge, then falls back to what the browser exposes. */
export function useSystemStats(intervalMs = 5000): SystemStats | null {
  const [stats, setStats] = useState<SystemStats | null>(null)

  useEffect(() => {
    let alive = true
    let battery: BatteryLike | null = null
    const update = () => {
      void read().then((next) => {
        if (alive) setStats(next)
      })
    }
    const onBattery = () => update()
    void browserBattery().then((value) => {
      if (!alive || !value) return
      battery = value
      value.addEventListener?.('levelchange', onBattery)
      value.addEventListener?.('chargingchange', onBattery)
      update()
    })
    update()
    const timer = window.setInterval(update, intervalMs)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      alive = false
      window.clearInterval(timer)
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
      battery?.removeEventListener?.('levelchange', onBattery)
      battery?.removeEventListener?.('chargingchange', onBattery)
    }
  }, [intervalMs])

  return stats
}
