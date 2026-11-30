import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import { feedTarget, loadHome, parseFeed } from '../src/worker/hudData'

/**
 * The HUD reads feeds through the Worker, so the two things that must not slip
 * are the parser producing a usable list and the target guard refusing to turn
 * the deployment into a proxy for localhost or cloud metadata.
 */

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Örnek &amp; Blog</title>
  <link>https://example.com</link>
  <item>
    <title><![CDATA[İlk <b>yazı</b>]]></title>
    <link>https://example.com/1</link>
    <pubDate>Mon, 30 Nov 2026 08:00:00 GMT</pubDate>
  </item>
  <item>
    <title>İkinci yazı</title>
    <link>https://example.com/2</link>
    <pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate>
  </item>
  <item>
    <title>Tekrar</title>
    <link>https://example.com/1</link>
    <pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate>
  </item>
  <item>
    <title>Tehlikeli</title>
    <link>javascript:alert(1)</link>
  </item>
</channel></rss>`

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Akışı</title>
  <entry>
    <title>Atom başlığı</title>
    <link rel="alternate" href="https://example.org/atom/1" />
    <updated>2026-11-30T09:30:00Z</updated>
  </entry>
</feed>`

describe('parseFeed', () => {
  test('reads RSS items, decodes entities and sorts newest first', () => {
    const result = parseFeed(RSS, 'https://example.com/feed.xml')
    expect(result.url).toBe('https://example.com/feed.xml')
    expect(result.title).toBe('Örnek & Blog')
    expect(result.items.map((item) => item.link)).toEqual([
      'https://example.com/2',
      'https://example.com/1',
    ])
    expect(result.items[1]?.title).toBe('İlk yazı')
    expect(result.items.every((item) => item.link.startsWith('https://'))).toBe(
      true,
    )
  })

  test('reads Atom entries with self-closing links', () => {
    const result = parseFeed(ATOM, 'https://example.org/feed.xml')
    expect(result.title).toBe('Atom Akışı')
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      title: 'Atom başlığı',
      link: 'https://example.org/atom/1',
      source: 'Atom Akışı',
    })
    expect(result.items[0]?.publishedAt).toBe(
      Date.parse('2026-11-30T09:30:00Z'),
    )
  })
})

describe('feedTarget', () => {
  test('accepts public http(s) feeds', () => {
    expect(feedTarget('https://example.com/feed.xml')?.href).toBe(
      'https://example.com/feed.xml',
    )
    expect(feedTarget('http://example.com:80/rss')?.port).toBe('')
    expect(feedTarget('https://example.com:443/rss')?.hostname).toBe(
      'example.com',
    )
  })

  test('refuses LAN, metadata and non-http targets', () => {
    for (const url of [
      'http://localhost:8787/feed',
      'https://app.localhost/feed',
      'http://127.0.0.1/feed',
      'http://[::1]/feed',
      'http://[fd00::1]/feed',
      'http://2130706433/feed',
      'http://10.0.0.4/feed',
      'http://192.168.1.5/feed',
      'http://172.20.1.1/feed',
      'http://169.254.169.254/latest/meta-data',
      'http://metadata.google.internal/',
      'https://nas.local/feed',
      'https://user:pass@example.com/feed',
      'https://example.com:8080/feed',
      'file:///etc/passwd',
      `https://example.com/${'a'.repeat(500)}`,
    ]) {
      expect(feedTarget(url)).toBeNull()
    }
  })
})

describe('home data', () => {
  test('reports an unconfigured home without touching the network', async () => {
    const home = await loadHome({} as Env)
    expect(home.configured).toBe(false)
    expect(home.source).toBeNull()
    expect(home.devices).toEqual([])
    expect(home.hint).toContain('HA_URL')
  })
})

describe('HUD routes', () => {
  const env = {
    ASSETS: { fetch: async () => new Response('asset') },
  } as unknown as Env
  const app = createApp()

  test('feed and home require a session', async () => {
    for (const path of [
      '/api/feed?url=https%3A%2F%2Fexample.com%2Ffeed.xml',
      '/api/home',
    ]) {
      const response = await app.request(path, {}, env)
      expect(response.status).toBe(401)
    }
  })

  test('home toggle rejects a foreign origin before the session check', async () => {
    const response = await app.request(
      'https://murekkep.example/api/home/toggle',
      {
        method: 'POST',
        headers: {
          origin: 'https://evil.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ id: 'light.one', on: true }),
      },
      env,
    )
    expect(response.status).toBe(403)
  })
})
