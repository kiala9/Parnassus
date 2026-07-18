// Ported from @mariozechner/pi-ai@0.70.6 dist/utils/oauth/google-antigravity.js (MIT per package metadata; tarball shasum 600d04c6bbbe296c6374d46a7c22cd9baacbf4a4; no LICENSE file packaged)

/**
 * Antigravity OAuth flow (Gemini 3, Claude, GPT-OSS via Google Cloud)
 */
import type { OAuthCredentials } from '@earendil-works/pi-ai'
import type { Server } from 'node:http'
import { oauthErrorHtml, oauthSuccessHtml } from './oauth-page.js'
import { generatePKCE } from './pkce.js'

const CALLBACK_HOST = process.env.PI_OAUTH_CALLBACK_HOST || '127.0.0.1'

const decode = (s: string): string => atob(s)
const CLIENT_ID = decode(
  'MTA3MTAwNjA2MDU5MS10bWhzc2luMmgyMWxjcmUyMzV2dG9sb2poNGc0MDNlcC5hcHBzLmdvb2dsZXVzZXJjb250ZW50LmNvbQ==',
)
const CLIENT_SECRET = decode('R09DU1BYLUs1OEZXUjQ4NkxkTEoxbUxCOHNYQzR6NnFEQWY=')
const REDIRECT_URI = 'http://localhost:51121/oauth-callback'
const SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs',
]
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const DEFAULT_PROJECT_ID = 'rising-fact-p41fc'

export interface AntigravityCredentials extends OAuthCredentials {
  projectId: string
  email?: string
}

export interface AntigravityLoginCallbacks {
  onAuth: (info: { url: string; instructions?: string }) => void
  onProgress?: (message: string) => void
  onManualCodeInput?: () => Promise<string>
  signal?: AbortSignal
}

interface CallbackResult {
  code: string
  state: string
}

interface CallbackServer {
  server: Server
  cancelWait: () => void
  waitForCode: () => Promise<CallbackResult | null>
}

async function getNodeCreateServer(): Promise<typeof import('node:http').createServer> {
  const { createServer } = await import('node:http')
  return createServer
}

async function startCallbackServer(): Promise<CallbackServer> {
  const createServer = await getNodeCreateServer()
  return new Promise((resolve, reject) => {
    let settleWait: ((value: CallbackResult | null) => void) | undefined
    const waitForCodePromise = new Promise<CallbackResult | null>((resolveWait) => {
      let settled = false
      settleWait = (value) => {
        if (settled) return
        settled = true
        resolveWait(value)
      }
    })

    const server = createServer((req, res) => {
      const url = new URL(req.url || '', 'http://localhost:51121')
      if (url.pathname === '/oauth-callback') {
        const code = url.searchParams.get('code')
        const state = url.searchParams.get('state')
        const error = url.searchParams.get('error')
        if (error) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(oauthErrorHtml('Google authentication did not complete.', `Error: ${error}`))
          return
        }
        if (code && state) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(oauthSuccessHtml('Google authentication completed. You can close this window.'))
          settleWait?.({ code, state })
        } else {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(oauthErrorHtml('Missing code or state parameter.'))
        }
      } else {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(oauthErrorHtml('Callback route not found.'))
      }
    })

    server.on('error', (err) => {
      reject(err)
    })

    server.listen(51121, CALLBACK_HOST, () => {
      resolve({
        server,
        cancelWait: () => {
          settleWait?.(null)
        },
        waitForCode: () => waitForCodePromise,
      })
    })
  })
}

function parseRedirectUrl(input: string): { code?: string; state?: string } {
  const value = input.trim()
  if (!value) return {}
  try {
    const url = new URL(value)
    const parsed: { code?: string; state?: string } = {}
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    if (code) parsed.code = code
    if (state) parsed.state = state
    return parsed
  } catch {
    return {}
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Login cancelled')
  }
}

async function discoverProject(accessToken: string, onProgress?: (message: string) => void): Promise<string> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'User-Agent': 'google-api-nodejs-client/9.15.1',
    'X-Goog-Api-Client': 'google-cloud-sdk vscode_cloudshelleditor/0.1',
    'Client-Metadata': JSON.stringify({
      ideType: 'IDE_UNSPECIFIED',
      platform: 'PLATFORM_UNSPECIFIED',
      pluginType: 'GEMINI',
    }),
  }

  const endpoints = [
    'https://cloudcode-pa.googleapis.com',
    'https://daily-cloudcode-pa.sandbox.googleapis.com',
  ]

  onProgress?.('Checking for existing project...')
  for (const endpoint of endpoints) {
    try {
      const loadResponse = await fetch(`${endpoint}/v1internal:loadCodeAssist`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          metadata: {
            ideType: 'IDE_UNSPECIFIED',
            platform: 'PLATFORM_UNSPECIFIED',
            pluginType: 'GEMINI',
          },
        }),
      })
      if (loadResponse.ok) {
        const data = (await loadResponse.json()) as {
          cloudaicompanionProject?: string | { id?: string }
        }
        if (typeof data.cloudaicompanionProject === 'string' && data.cloudaicompanionProject) {
          return data.cloudaicompanionProject
        }
        if (
          data.cloudaicompanionProject &&
          typeof data.cloudaicompanionProject === 'object' &&
          data.cloudaicompanionProject.id
        ) {
          return data.cloudaicompanionProject.id
        }
      }
    } catch {
      // try next endpoint
    }
  }

  onProgress?.('Using default project...')
  return DEFAULT_PROJECT_ID
}

async function getUserEmail(accessToken: string): Promise<string | undefined> {
  try {
    const response = await fetch('https://www.googleapis.com/oauth2/v1/userinfo?alt=json', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (response.ok) {
      const data = (await response.json()) as { email?: string }
      return data.email
    }
  } catch {
    // optional
  }
  return undefined
}

export async function refreshAntigravityToken(
  refreshToken: string,
  projectId: string,
): Promise<AntigravityCredentials> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })

  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Antigravity token refresh failed: ${error}`)
  }

  const data = (await response.json()) as {
    refresh_token?: string
    access_token: string
    expires_in: number
  }

  return {
    refresh: data.refresh_token || refreshToken,
    access: data.access_token,
    expires: Date.now() + data.expires_in * 1000 - 5 * 60 * 1000,
    projectId,
  }
}

export function antigravityToRequestAuth(credentials: AntigravityCredentials): string {
  return JSON.stringify({ token: credentials.access, projectId: credentials.projectId })
}

export async function loginAntigravity(callbacks: AntigravityLoginCallbacks): Promise<AntigravityCredentials> {
  throwIfAborted(callbacks.signal)
  const { verifier, challenge } = await generatePKCE()

  callbacks.onProgress?.('Starting local server for OAuth callback...')
  const server = await startCallbackServer()
  let code: string | undefined

  try {
    const authParams = new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      scope: SCOPES.join(' '),
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: verifier,
      access_type: 'offline',
      prompt: 'consent',
    })
    const authUrl = `${AUTH_URL}?${authParams.toString()}`

    callbacks.onAuth({
      url: authUrl,
      instructions: 'Complete the sign-in in your browser.',
    })

    callbacks.onProgress?.('Waiting for OAuth callback...')

    if (callbacks.onManualCodeInput) {
      let manualInput: string | undefined
      let manualError: Error | undefined
      const manualPromise = callbacks
        .onManualCodeInput()
        .then((input) => {
          manualInput = input
          server.cancelWait()
        })
        .catch((err: unknown) => {
          manualError = err instanceof Error ? err : new Error(String(err))
          server.cancelWait()
        })

      const result = await server.waitForCode()
      throwIfAborted(callbacks.signal)

      if (manualError) {
        throw manualError
      }
      if (result?.code) {
        if (result.state !== verifier) {
          throw new Error('OAuth state mismatch - possible CSRF attack')
        }
        code = result.code
      } else if (manualInput) {
        const parsed = parseRedirectUrl(manualInput)
        if (parsed.state && parsed.state !== verifier) {
          throw new Error('OAuth state mismatch - possible CSRF attack')
        }
        code = parsed.code
      }

      if (!code) {
        await manualPromise
        throwIfAborted(callbacks.signal)
        if (manualError) {
          throw manualError
        }
        if (manualInput) {
          const parsed = parseRedirectUrl(manualInput)
          if (parsed.state && parsed.state !== verifier) {
            throw new Error('OAuth state mismatch - possible CSRF attack')
          }
          code = parsed.code
        }
      }
    } else {
      const result = await server.waitForCode()
      throwIfAborted(callbacks.signal)
      if (result?.code) {
        if (result.state !== verifier) {
          throw new Error('OAuth state mismatch - possible CSRF attack')
        }
        code = result.code
      }
    }

    if (!code) {
      throw new Error('No authorization code received')
    }

    callbacks.onProgress?.('Exchanging authorization code for tokens...')
    const tokenResponse = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        code,
        grant_type: 'authorization_code',
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
      }),
      ...(callbacks.signal ? { signal: callbacks.signal } : {}),
    })

    if (!tokenResponse.ok) {
      const error = await tokenResponse.text()
      throw new Error(`Token exchange failed: ${error}`)
    }

    const tokenData = (await tokenResponse.json()) as {
      refresh_token?: string
      access_token: string
      expires_in: number
    }

    if (!tokenData.refresh_token) {
      throw new Error('No refresh token received. Please try again.')
    }

    callbacks.onProgress?.('Getting user info...')
    const email = await getUserEmail(tokenData.access_token)
    const projectId = await discoverProject(tokenData.access_token, callbacks.onProgress)

    const credentials: AntigravityCredentials = {
      refresh: tokenData.refresh_token,
      access: tokenData.access_token,
      expires: Date.now() + tokenData.expires_in * 1000 - 5 * 60 * 1000,
      projectId,
    }
    if (email) {
      credentials.email = email
    }
    return credentials
  } finally {
    server.server.close()
  }
}

export const antigravityOAuthProvider = {
  id: 'google-antigravity',
  name: 'Antigravity (Gemini 3, Claude, GPT-OSS)',
  usesCallbackServer: true as const,
  async login(callbacks: AntigravityLoginCallbacks): Promise<AntigravityCredentials> {
    return loginAntigravity(callbacks)
  },
  async refreshToken(credentials: OAuthCredentials): Promise<AntigravityCredentials> {
    const creds = credentials as AntigravityCredentials
    if (!creds.projectId || typeof creds.projectId !== 'string') {
      throw new Error('Antigravity credentials missing projectId')
    }
    return refreshAntigravityToken(creds.refresh, creds.projectId)
  },
  getApiKey(credentials: OAuthCredentials): string {
    const creds = credentials as AntigravityCredentials
    return antigravityToRequestAuth(creds)
  },
}
