/**
 * JarvisBridge v1 — the narrow web -> Android bridge.
 *
 * The Android shell injects one object named `JarvisBridge`. A page can call
 * only the methods below; there is deliberately no generic invoke(), Intent,
 * class-name, file or system API on this object.
 *
 * Contract:
 *   takeSharedText(requestId)  -> BridgeReply<SharedText | null>
 *   openQuickCapture(requestId) -> reserved; not exposed yet
 *   navigateTo(requestId, "shopping") -> reserved; not exposed yet
 *
 * Every call returns one JSON reply:
 *   { "v": 1, "requestId": "...", "ok": true, "data": ... }
 *   { "v": 1, "requestId": "...", "ok": false, "error": { "code": "..." } }
 *
 * `requestId` is 8–80 characters from [A-Za-z0-9_-]. Shared text is capped at
 * 4000 characters by Android and marked with `truncated` when it was clipped.
 */
export const JARVIS_BRIDGE_VERSION = 1

const MAX_SHARED_TEXT = 4000
const REQUEST_ID = /^[A-Za-z0-9_-]{8,80}$/

export type SharedText = {
  kind: 'shared-text'
  text: string
  truncated: boolean
}

export type JarvisBridge = {
  /** Takes the pending ACTION_SEND text once; null data means nothing pending. */
  takeSharedText?: (requestId: string) => string
}

declare global {
  interface Window {
    /** Only present inside the Android shell. */
    JarvisBridge?: JarvisBridge
  }
}

function newRequestId(): string {
  return `share-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`.slice(0, 80)
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** Validates a reply and returns the shared text, or null for no/invalid data. */
export function parseSharedTextReply(
  raw: string,
  requestId: string,
): SharedText | null {
  if (!REQUEST_ID.test(requestId) || typeof raw !== 'string') return null

  let value: unknown
  try {
    value = JSON.parse(raw) as unknown
  } catch {
    return null
  }

  const reply = record(value)
  if (!reply) return null
  if (reply.v !== JARVIS_BRIDGE_VERSION) return null
  if (reply.requestId !== requestId || reply.ok !== true) return null
  if (reply.data === null) return null

  const data = record(reply.data)
  if (!data || data.kind !== 'shared-text') return null
  if (typeof data.text !== 'string' || !data.text.trim()) return null
  if (data.text.length > MAX_SHARED_TEXT) return null

  return {
    kind: 'shared-text',
    text: data.text,
    truncated: data.truncated === true,
  }
}

/** Pulls the pending share once when the authenticated workspace mounts. */
export function takeSharedText(): SharedText | null {
  const host = globalThis as typeof globalThis & {
    JarvisBridge?: JarvisBridge
  }
  const bridge = host.JarvisBridge
  if (!bridge?.takeSharedText) return null

  const requestId = newRequestId()
  try {
    return parseSharedTextReply(bridge.takeSharedText(requestId), requestId)
  } catch {
    return null
  }
}
