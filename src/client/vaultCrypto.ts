/** Web Crypto helpers for the locked-notes vault (AES-GCM + PBKDF2). */

export const VAULT_CHECK_TEXT = 'murekkep-kasa-v1'
export const VAULT_ITERATIONS = 250_000

export function bytesToB64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function b64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index)
  return bytes
}

export async function deriveVaultKey(
  passphrase: string,
  salt: Uint8Array,
  iterations = VAULT_ITERATIONS,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptVaultText(
  key: CryptoKey,
  value: string,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(value),
  )
  return `${bytesToB64(iv)}.${bytesToB64(new Uint8Array(encrypted))}`
}

export async function decryptVaultText(
  key: CryptoKey,
  blob: string,
): Promise<string> {
  const [ivPart, cipherPart] = blob.split('.')
  if (!ivPart || !cipherPart) throw new Error('Kasa kaydı bozuk.')
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(ivPart) as BufferSource },
    key,
    b64ToBytes(cipherPart) as BufferSource,
  )
  return new TextDecoder().decode(decrypted)
}
