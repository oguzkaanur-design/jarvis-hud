import { createApp } from './app'
import type { Env } from './auth'
import { withSecurityHeaders } from './security'

const app = createApp()

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    try {
      return withSecurityHeaders(await app.fetch(request, env, ctx), request, env)
    } catch (error) {
      console.error('murekkep-worker', error)
      return withSecurityHeaders(
        Response.json(
          { error: 'Beklenmeyen bir hata oluştu. Lütfen tekrar dene.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } },
        ),
        request,
        env,
      )
    }
  },
}
