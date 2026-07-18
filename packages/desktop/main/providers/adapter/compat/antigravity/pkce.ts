// Ported from @mariozechner/pi-ai@0.70.6 dist/utils/oauth/pkce.js (MIT per package metadata; tarball shasum 600d04c6bbbe296c6374d46a7c22cd9baacbf4a4; no LICENSE file packaged)

/**
 * PKCE utilities using Web Crypto API.
 * Works in both Node.js 20+ and browsers.
 */

function base64urlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

export interface PkcePair {
  verifier: string
  challenge: string
}

/**
 * Generate PKCE code verifier and challenge.
 */
export async function generatePKCE(): Promise<PkcePair> {
  const verifierBytes = new Uint8Array(32)
  crypto.getRandomValues(verifierBytes)
  const verifier = base64urlEncode(verifierBytes)

  const encoder = new TextEncoder()
  const data = encoder.encode(verifier)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  const challenge = base64urlEncode(new Uint8Array(hashBuffer))

  return { verifier, challenge }
}
