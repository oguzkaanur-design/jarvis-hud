import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  pauseTimer,
  resetTimer,
  restoreTimer,
  selectTimerMinutes,
  silenceTimer,
  startTimer,
  TIMER_STORAGE_KEY,
  useTimer,
} from '../src/client/timer'

/**
 * Bun has no DOM or Web Audio. A tiny context is enough to observe the alarm:
 * `resume()` counts alarm activations and `createOscillator()` counts chimes.
 */
const oscillators: unknown[] = []
const storedValues = new Map<string, string>()
let resumeCalls = 0

class FakeAudioContext {
  currentTime = 0
  destination = {}
  state = 'running'

  async resume() {
    resumeCalls += 1
  }

  createOscillator() {
    const oscillator = {
      type: 'sine',
      frequency: { setValueAtTime() {} },
      connect() {},
      start() {},
      stop() {},
    }
    oscillators.push(oscillator)
    return oscillator
  }

  createGain() {
    return {
      gain: {
        setValueAtTime() {},
        exponentialRampToValueAtTime() {},
      },
      connect() {},
    }
  }
}

/** Render the real hook on the server so the test observes its public state. */
function TimerProbe() {
  const timer = useTimer()
  return createElement(
    'span',
    null,
    [
      timer.running,
      timer.finished,
      timer.ringing,
      timer.remaining,
      timer.minutes,
    ].join('|'),
  )
}

function timerState() {
  const markup = renderToStaticMarkup(createElement(TimerProbe))
  const text = markup.slice(markup.indexOf('>') + 1, markup.lastIndexOf('<'))
  const [running, finished, ringing, remaining, minutes] = text.split('|')
  return {
    running: running === 'true',
    finished: finished === 'true',
    ringing: ringing === 'true',
    remaining: Number(remaining),
    minutes: Number(minutes),
  }
}

beforeAll(() => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: globalThis,
  })
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    value: FakeAudioContext,
  })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      clear: () => storedValues.clear(),
      getItem: (key: string) => storedValues.get(key) ?? null,
      key: () => null,
      get length() {
        return storedValues.size
      },
      removeItem: (key: string) => storedValues.delete(key),
      setItem: (key: string, value: string) => storedValues.set(key, value),
    },
  })
})

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(new Date('2026-11-29T12:00:00.000Z'))
  storedValues.clear()
  silenceTimer()
  selectTimerMinutes(1)
  resetTimer()
  oscillators.length = 0
  resumeCalls = 0
})

afterEach(() => {
  silenceTimer()
  jest.clearAllTimers()
  jest.useRealTimers()
})

afterAll(() => {
  Reflect.deleteProperty(globalThis, 'window')
  Reflect.deleteProperty(globalThis, 'AudioContext')
  Reflect.deleteProperty(globalThis, 'localStorage')
})

describe('timer', () => {
  test('starts from the selected duration and counts down', () => {
    selectTimerMinutes(2)
    startTimer()

    expect(timerState()).toMatchObject({
      running: true,
      finished: false,
      ringing: false,
      remaining: 120,
      minutes: 2,
    })

    jest.advanceTimersByTime(1_000)

    expect(timerState()).toMatchObject({
      running: true,
      remaining: 119,
    })
  })

  test('pauses at the remaining time and resumes from there', () => {
    startTimer()
    jest.advanceTimersByTime(10_000)
    pauseTimer()

    expect(timerState()).toMatchObject({
      running: false,
      finished: false,
      ringing: false,
      remaining: 50,
    })

    jest.advanceTimersByTime(5_000)
    expect(timerState().remaining).toBe(50)

    startTimer()
    jest.advanceTimersByTime(50_000)

    expect(timerState()).toMatchObject({
      running: false,
      finished: true,
      ringing: true,
      remaining: 0,
    })
  })

  test('resets to the selected duration and stops the ticking', () => {
    startTimer()
    jest.advanceTimersByTime(15_000)
    resetTimer()

    expect(timerState()).toMatchObject({
      running: false,
      finished: false,
      ringing: false,
      remaining: 60,
      minutes: 1,
    })

    jest.advanceTimersByTime(5_000)
    expect(timerState().remaining).toBe(60)
  })

  test('restores a running countdown from its saved end time', () => {
    startTimer()
    jest.advanceTimersByTime(10_000)
    expect(timerState().remaining).toBe(50)

    // A reload re-runs the module; calling the restore path is equivalent.
    restoreTimer()

    expect(timerState()).toMatchObject({
      running: true,
      finished: false,
      ringing: false,
      remaining: 50,
      minutes: 1,
    })

    jest.advanceTimersByTime(50_000)
    expect(timerState()).toMatchObject({
      running: false,
      finished: true,
      ringing: true,
      remaining: 0,
    })
  })

  test('restores a paused countdown without restarting it', () => {
    startTimer()
    jest.advanceTimersByTime(10_000)
    pauseTimer()

    restoreTimer()

    expect(timerState()).toMatchObject({
      running: false,
      finished: false,
      ringing: false,
      remaining: 50,
    })

    jest.advanceTimersByTime(5_000)
    expect(timerState().remaining).toBe(50)
  })

  test('writes the selected duration and state to local storage', () => {
    selectTimerMinutes(2)
    startTimer()

    const stored = JSON.parse(
      storedValues.get(TIMER_STORAGE_KEY) ?? '{}',
    ) as {
      minutes?: number
      remaining?: number
      endsAt?: number
      running?: boolean
      finished?: boolean
    }

    expect(stored.minutes).toBe(2)
    expect(stored.remaining).toBe(120)
    expect(stored.running).toBe(true)
    expect(stored.finished).toBe(false)
    expect(stored.endsAt).toBe(Date.now() + 120_000)
  })

  test('fires the alarm once on finish and keeps it ringing past 15 seconds', () => {
    startTimer()
    jest.advanceTimersByTime(60_000)

    expect(timerState()).toMatchObject({
      running: false,
      finished: true,
      ringing: true,
      remaining: 0,
    })
    // The timeout and the 250 ms ticker can both reach the finish line; the
    // alarm must start only once.
    expect(resumeCalls).toBe(1)
    expect(oscillators).toHaveLength(8)

    jest.advanceTimersByTime(15_000)

    expect(timerState().ringing).toBe(true)
    expect(resumeCalls).toBe(1)
    expect(oscillators.length).toBeGreaterThan(8)

    silenceTimer()
    expect(timerState().ringing).toBe(false)

    const chimeCount = oscillators.length
    jest.advanceTimersByTime(10_000)
    expect(oscillators).toHaveLength(chimeCount)
  })
})
