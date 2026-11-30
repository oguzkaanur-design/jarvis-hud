import { describe, expect, test } from 'bun:test'
import {
  VAULT_CHECK_TEXT,
  b64ToBytes,
  bytesToB64,
  decryptVaultText,
  deriveVaultKey,
  encryptVaultText,
} from '../src/client/vaultCrypto'

const salt = new Uint8Array(16).fill(7)
const iterations = 1_000

describe('vault cryptography', () => {
  test('base64 helpers round-trip arbitrary bytes', () => {
    const bytes = new Uint8Array([0, 1, 2, 127, 128, 254, 255])
    expect(Array.from(b64ToBytes(bytesToB64(bytes)))).toEqual(Array.from(bytes))
  })

  test('the same passphrase and salt reproduce the key', async () => {
    const first = await deriveVaultKey('doğru at kazığa bağlanır', salt, iterations)
    const second = await deriveVaultKey('doğru at kazığa bağlanır', salt, iterations)
    const blob = await encryptVaultText(first, VAULT_CHECK_TEXT)
    expect(await decryptVaultText(second, blob)).toBe(VAULT_CHECK_TEXT)
  })

  test('a different passphrase cannot decrypt the record', async () => {
    const right = await deriveVaultKey('kasa-şifresi-123', salt, iterations)
    const wrong = await deriveVaultKey('kasa-şifresi-124', salt, iterations)
    const blob = await encryptVaultText(right, 'gizli not')
    await expect(decryptVaultText(wrong, blob)).rejects.toThrow()
  })

  test('AES-GCM rejects a tampered ciphertext', async () => {
    const key = await deriveVaultKey('kasa-şifresi-123', salt, iterations)
    const blob = await encryptVaultText(key, 'bütçe kararı')
    const [iv, cipher] = blob.split('.')
    const bytes = b64ToBytes(cipher!)
    bytes[0] = (bytes[0] ?? 0) ^ 1
    await expect(
      decryptVaultText(key, `${iv}.${bytesToB64(bytes)}`),
    ).rejects.toThrow()
  })

  test('every encryption uses a fresh IV', async () => {
    const key = await deriveVaultKey('kasa-şifresi-123', salt, iterations)
    const first = await encryptVaultText(key, 'aynı metin')
    const second = await encryptVaultText(key, 'aynı metin')
    expect(first).not.toBe(second)
    expect(await decryptVaultText(key, first)).toBe('aynı metin')
    expect(await decryptVaultText(key, second)).toBe('aynı metin')
  })
})
