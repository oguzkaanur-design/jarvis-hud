import { describe, expect, test } from 'bun:test'
import type { Env } from '../src/worker/auth'
import { withSecurityHeaders } from '../src/worker/security'

const env = { APP_ORIGIN: 'https://app.example' } as Env
const request = new Request('https://app.example/api/health')

describe('security headers', () => {
  test('adds the baseline headers and a strict policy', () => {
    const response = withSecurityHeaders(new Response('ok'), request, env)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('referrer-policy')).toBe(
      'strict-origin-when-cross-origin',
    )
    expect(response.headers.get('content-security-policy')).toContain(
      "default-src 'self'",
    )
    // The install links fetch the newest Korb APK from GitHub's public API.
    expect(response.headers.get('content-security-policy')).toContain(
      'https://api.github.com',
    )
    // The voice modal needs getUserMedia; a blanket microphone=() blocks it
    // before the browser can ever show a permission prompt.
    expect(response.headers.get('permissions-policy')).toContain(
      'microphone=(self)',
    )
  })

  test('keeps a stricter route policy such as the share page', () => {
    const response = withSecurityHeaders(
      new Response('<!doctype html>', {
        headers: {
          'Content-Security-Policy':
            "default-src 'none'; style-src 'unsafe-inline'",
        },
      }),
      new Request('https://app.example/s/token'),
      env,
    )
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'",
    )
  })
})
