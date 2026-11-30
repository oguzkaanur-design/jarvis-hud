import { useSyncExternalStore } from 'react'

/** Quick countdown choices shown in the HUD widget, in minutes. */
export const TIMER_PRESETS = [5, 10, 15, 25, 30] as const

/** Range accepted by the custom duration field. */
export const TIMER_MIN_MINUTES = 1
export const TIMER_MAX_MINUTES = 240

const DEFAULT_MINUTES = 15
export const TIMER_STORAGE_KEY = 'murekkep.timer.v1'

export type TimerSnapshot = {
  minutes: number
  remaining: number
  running: boolean
  finished: boolean
  ringing: boolean
}

type StoredTimer = {
  minutes: number
  remaining: number
  endsAt: number
  running: boolean
  finished: boolean
}

const listeners = new Set<() => void>()

let minutes: number = DEFAULT_MINUTES
let remaining = DEFAULT_MINUTES * 60
let endsAt = 0
let running = false
let finished = false
let ringing = false
let ticker: number | null = null
let endTimer: number | null = null

let snapshot: TimerSnapshot = {
  minutes,
  remaining,
  running,
  finished,
  ringing,
}

function emit(patch?: Partial<TimerSnapshot>) {
  snapshot = { ...snapshot, ...patch }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): TimerSnapshot {
  return snapshot
}

/** The widget is the only consumer; the module keeps ticking without it. */
export function useTimer(): TimerSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/* -------------------------------- storage -------------------------------- */

function persistTimer() {
  if (typeof window === 'undefined') return
  try {
    const stored: StoredTimer = {
      minutes,
      remaining,
      endsAt,
      running,
      finished,
    }
    window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // Private mode or a full quota must not break the running timer.
  }
}

/** Rebuild the store from the last transition saved before a page reload. */
export function restoreTimer() {
  if (typeof window === 'undefined') return
  clearTimers()
  stopAlarmSound()
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(TIMER_STORAGE_KEY)
  } catch {
    return
  }
  if (!raw) return

  let stored: Partial<StoredTimer>
  try {
    stored = JSON.parse(raw) as Partial<StoredTimer>
  } catch {
    return
  }

  const savedMinutes = Number(stored.minutes)
  if (
    !Number.isInteger(savedMinutes) ||
    savedMinutes < TIMER_MIN_MINUTES ||
    savedMinutes > TIMER_MAX_MINUTES
  ) {
    return
  }

  const total = savedMinutes * 60
  const savedRemaining = Number(stored.remaining)
  if (!Number.isFinite(savedRemaining) || savedRemaining < 0) return

  minutes = savedMinutes
  ringing = false

  if (stored.running === true && Number.isFinite(stored.endsAt)) {
    const savedEndsAt = Number(stored.endsAt)
    const left = Math.max(0, Math.ceil((savedEndsAt - Date.now()) / 1000))
    if (left > 0) {
      running = true
      finished = false
      endsAt = savedEndsAt
      remaining = Math.min(total, left)
      snapshot = { minutes, remaining, running, finished, ringing }
      startTicking()
      return
    }
    // The tab was closed past the end time. Do not auto-play audio on load;
    // the finished state is enough until the user acts.
    running = false
    finished = true
    endsAt = 0
    remaining = 0
  } else if (stored.finished === true) {
    running = false
    finished = true
    endsAt = 0
    remaining = 0
  } else {
    running = false
    finished = false
    endsAt = 0
    remaining = Math.min(total, Math.round(savedRemaining))
  }

  snapshot = { minutes, remaining, running, finished, ringing }
  persistTimer()
}

/* --------------------------------- audio --------------------------------- */

let audioContext: AudioContext | null = null
let alarmNodes: OscillatorNode[] = []
let alarmTimer: number | null = null

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (!audioContext) {
    const Ctor =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!Ctor) return null
    try {
      audioContext = new Ctor()
    } catch {
      return null
    }
  }
  return audioContext
}

/** Called from the start click, so the browser allows the later chime. */
function primeAudio() {
  const context = audio()
  if (context?.state === 'suspended') {
    void context.resume().catch(() => {})
  }
}

/** Stops the repeating chime without changing the public `ringing` state. */
function stopAlarmSound() {
  if (alarmTimer !== null) {
    window.clearInterval(alarmTimer)
    alarmTimer = null
  }
  for (const node of alarmNodes) {
    try {
      node.stop()
    } catch {
      // The note may already have finished on its own.
    }
  }
  alarmNodes = []
}

function silenceAlarm() {
  stopAlarmSound()
  if (snapshot.ringing) emit({ ringing: false })
}

/** One two-tone chime sequence. The caller repeats it while the alarm rings. */
function playChime(context: AudioContext) {
  alarmNodes = []
  const start = context.currentTime
  const beeps = 8
  for (let index = 0; index < beeps; index += 1) {
    const at = start + index * 0.36
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = index % 2 === 0 ? 'sine' : 'triangle'
    oscillator.frequency.setValueAtTime(index % 2 === 0 ? 880 : 660, at)
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(0.18, at + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(at)
    oscillator.stop(at + 0.24)
    alarmNodes.push(oscillator)
  }
}

/**
 * A repeating two-tone chime. It keeps ringing until the user presses
 * “Sesi kes” (or resets/starts the timer), so an alarm is never missed after
 * the old three-second window.
 */
function playAlarm() {
  const context = audio()
  if (!context) return
  stopAlarmSound()
  void context.resume().catch(() => {})

  emit({ ringing: true })
  const chime = () => playChime(context)
  chime()
  alarmTimer = window.setInterval(chime, 3_200)
}

/* --------------------------------- clock --------------------------------- */

function clearTimers() {
  if (ticker !== null) {
    window.clearInterval(ticker)
    ticker = null
  }
  if (endTimer !== null) {
    window.clearTimeout(endTimer)
    endTimer = null
  }
}

function finishTimer() {
  if (!running) return
  running = false
  remaining = 0
  finished = true
  endsAt = 0
  clearTimers()
  emit({ running: false, remaining: 0, finished: true })
  persistTimer()
  playAlarm()
}

function startTicking() {
  clearTimers()
  ticker = window.setInterval(() => {
    if (!running) return
    const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))
    if (left <= 0) {
      finishTimer()
      return
    }
    if (left !== remaining) {
      remaining = left
      emit({ remaining })
    }
  }, 250)
  endTimer = window.setTimeout(
    finishTimer,
    Math.max(0, endsAt - Date.now()),
  )
}

export function startTimer() {
  primeAudio()
  if (running) return
  silenceAlarm()
  if (finished || remaining <= 0) remaining = minutes * 60
  finished = false
  running = true
  endsAt = Date.now() + remaining * 1000
  emit({ running: true, finished: false, remaining })
  persistTimer()
  startTicking()
}

export function pauseTimer() {
  if (!running) return
  const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))
  if (left <= 0) {
    finishTimer()
    return
  }
  running = false
  remaining = left
  endsAt = 0
  clearTimers()
  emit({ running: false, remaining })
  persistTimer()
}

export function toggleTimer() {
  if (running) pauseTimer()
  else startTimer()
}

export function resetTimer() {
  clearTimers()
  silenceAlarm()
  running = false
  finished = false
  remaining = minutes * 60
  endsAt = 0
  emit({ running: false, finished: false, remaining })
  persistTimer()
}

export function selectTimerMinutes(value: number) {
  if (
    !Number.isInteger(value) ||
    value < TIMER_MIN_MINUTES ||
    value > TIMER_MAX_MINUTES
  ) {
    return
  }
  clearTimers()
  silenceAlarm()
  minutes = value
  running = false
  finished = false
  remaining = value * 60
  endsAt = 0
  emit({ minutes, running: false, finished: false, remaining })
  persistTimer()
}

export function silenceTimer() {
  silenceAlarm()
}

restoreTimer()