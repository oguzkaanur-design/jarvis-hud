import { describe, expect, test } from 'bun:test'
import { parseSharedTextReply } from '../src/client/jarvisBridge'

const requestId = 'share-abc12345'

function reply(data: unknown) {
  return JSON.stringify({ v: 1, requestId, ok: true, data })
}

describe('JarvisBridge shared text', () => {
  test('accepts one valid v1 shared-text reply', () => {
    expect(
      parseSharedTextReply(
        reply({ kind: 'shared-text', text: 'Süt ve ekmek', truncated: false }),
        requestId,
      ),
    ).toEqual({ kind: 'shared-text', text: 'Süt ve ekmek', truncated: false })
  })

  test('reports a clipped share', () => {
    expect(
      parseSharedTextReply(
        reply({ kind: 'shared-text', text: 'uzun metin', truncated: true }),
        requestId,
      ),
    ).toEqual({ kind: 'shared-text', text: 'uzun metin', truncated: true })
  })

  test('treats null data as no pending share', () => {
    expect(parseSharedTextReply(reply(null), requestId)).toBeNull()
  })

  test('rejects a reply for another request or version', () => {
    expect(parseSharedTextReply(reply({ kind: 'shared-text', text: 'x' }), 'other-123')).toBeNull()
    expect(
      parseSharedTextReply(
        JSON.stringify({
          v: 2,
          requestId,
          ok: true,
          data: { kind: 'shared-text', text: 'x' },
        }),
        requestId,
      ),
    ).toBeNull()
  })

  test('rejects errors and malformed payloads', () => {
    expect(
      parseSharedTextReply(
        JSON.stringify({
          v: 1,
          requestId,
          ok: false,
          error: { code: 'invalid_request' },
        }),
        requestId,
      ),
    ).toBeNull()
    expect(parseSharedTextReply('{', requestId)).toBeNull()
    expect(parseSharedTextReply(reply({ kind: 'other', text: 'x' }), requestId)).toBeNull()
    expect(parseSharedTextReply(reply({ kind: 'shared-text', text: 42 }), requestId)).toBeNull()
    expect(parseSharedTextReply(reply({ kind: 'shared-text', text: '   ' }), requestId)).toBeNull()
  })

  test('rejects text beyond the native 4000 character limit', () => {
    expect(
      parseSharedTextReply(
        reply({ kind: 'shared-text', text: 'a'.repeat(4001) }),
        requestId,
      ),
    ).toBeNull()
  })
})
