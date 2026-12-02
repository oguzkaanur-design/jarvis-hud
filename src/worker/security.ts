import type { Env } from './auth'

const isLoopback = (hostname: string): boolean =>
  hostname === 'localhost' ||
  hostname === '127.0.0.1' ||
  hostname === '[::1]' ||
  hostname === '::1'

type Address = { hostname: string; pathname: string; secure: boolean }

/** URL parsing that never throws on the response path. */
function addressOf(request: Request): Address | null {
  try {
    const url = new URL(request.url)
    return {
      hostname: url.hostname,
      pathname: url.pathname,
      secure: url.protocol === 'https:',
    }
  } catch {
    return null
  }
}

/**
 * The platform's tunnel host serves the un-bundled Vite dev server, which needs
 * an inline client script and the HMR socket. Built deployments use a different
 * domain and keep the strict policy.
 */
const isPlatformPreview = (hostname: string): boolean =>
  hostname.endsWith('.style.dev')

/** Local development needs inline scripts and the HMR socket. */
function development(address: Address | null, env: Env): boolean {
  if (address && (isLoopback(address.hostname) || isPlatformPreview(address.hostname)))
    return true
  if (!env.APP_ORIGIN) return false
  try {
    return isLoopback(new URL(env.APP_ORIGIN).hostname)
  } catch {
    return false
  }
}

function contentSecurityPolicy(dev: boolean): string {
  const framing =
    "frame-ancestors 'self' https://freebuff.com https://*.freebuff.com https://*.freebuff.page https://*.style.dev" +
    (dev ? ' http://localhost:* http://127.0.0.1:*' : '')
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    dev
      ? "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com"
      : "script-src 'self' https://static.cloudflareinsights.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "frame-src 'self' blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com https://cloudflareinsights.com https://api.github.com" +
      (dev ? ' http://localhost:* http://127.0.0.1:* ws: wss:' : ''),
    "form-action 'self'",
    framing,
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ')
}

/**
 * Security headers for every response, including static assets. Attachment
 * responses keep their own headers (and no document CSP) so PDFs/images can be
 * viewed, but still receive the common hardening headers.
 */
export function withSecurityHeaders(
  response: Response,
  request: Request,
  env: Env,
): Response {
  const headers = new Headers(response.headers)
  const address = addressOf(request)
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(self), geolocation=(), payment=(), usb=()',
  )
  headers.set('X-Permitted-Cross-Domain-Policies', 'none')
  headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
  // Attachments stay usable from the app itself, but no other origin may
  // embed or hotlink them.
  headers.set('Cross-Origin-Resource-Policy', 'same-origin')

  if (address?.secure)
    headers.set(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    )

  // A route may ship a stricter policy (the public share page does); keep it.
  if (
    !address?.pathname.startsWith('/api/files/') &&
    !headers.has('Content-Security-Policy')
  )
    headers.set(
      'Content-Security-Policy',
      contentSecurityPolicy(development(address, env)),
    )

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
