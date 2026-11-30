import { createServer } from 'node:http'

/**
 * A tiny GoTrue + PostgREST stand-in, used only by the session hand-off test.
 *
 * The point is to exercise supabase-js itself: the password grant returns a
 * session, the URL fragment is parsed by the library, and `/auth/v1/user` is
 * the endpoint it calls afterwards. Nothing here is a substitute for the real
 * project; it exists so the hand-off can be run and asserted without secrets.
 */

const PORT = Number(process.env.MOCK_SUPABASE_PORT ?? 54321)
const USER_ID = '11111111-1111-4111-8111-111111111111'

const user = () => ({
  id: USER_ID,
  aud: 'authenticated',
  role: 'authenticated',
  email: 'e2e@ornek.test',
  email_confirmed_at: '2026-01-01T00:00:00.000Z',
  phone: '',
  confirmed_at: '2026-01-01T00:00:00.000Z',
  last_sign_in_at: new Date().toISOString(),
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { full_name: 'E2E Kullanıcı' },
  identities: [],
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: new Date().toISOString(),
})

/**
 * auth-js decodes the access token to read its expiry, so the stand-in has to
 * return something JWT-shaped rather than an opaque string.
 */
const encode = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

const accessToken = (): string => {
  const now = Math.floor(Date.now() / 1000)
  return [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({
      sub: USER_ID,
      aud: 'authenticated',
      role: 'authenticated',
      email: 'e2e@ornek.test',
      session_id: 'mock-session',
      iat: now,
      exp: now + 3600,
    }),
    'mock-signature',
  ].join('.')
}

const session = () => ({
  access_token: accessToken(),
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: 'mock-refresh-token',
  user: user(),
})

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS',
  'access-control-expose-headers': '*',
}

function send(
  response: import('node:http').ServerResponse,
  status: number,
  body: unknown,
): void {
  const payload = body === undefined ? '' : JSON.stringify(body)
  response.writeHead(status, {
    ...CORS,
    'content-type': 'application/json',
    // A REST read that asks for a single object must not get an array.
    'content-range': Array.isArray(body) ? `0-${Math.max(0, body.length - 1)}/*` : '0-0/*',
  })
  response.end(payload)
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${PORT}`)
  const path = url.pathname

  if (request.method === 'OPTIONS') {
    response.writeHead(204, CORS)
    response.end()
    return
  }

  // ---- GoTrue ----
  if (path === '/auth/v1/token') {
    send(response, 200, session())
    return
  }
  if (path === '/auth/v1/user') {
    send(response, 200, user())
    return
  }
  if (path === '/auth/v1/logout') {
    send(response, 204, undefined)
    return
  }
  if (path === '/auth/v1/health') {
    send(response, 200, { name: 'mock', version: '1' })
    return
  }

  // ---- PostgREST ----
  if (path.startsWith('/rest/v1/')) {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const wantsObject = (request.headers.accept ?? '').includes('pgrst.object')
      send(response, 200, wantsObject ? null : [])
      return
    }
    if (path.startsWith('/rest/v1/rpc/')) {
      send(response, 204, undefined)
      return
    }
    send(response, 201, [])
    return
  }

  // ---- Storage and Realtime are not part of this check ----
  send(response, 404, { message: 'mock: not implemented' })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock supabase listening on http://127.0.0.1:${PORT}`)
})
