// Ported from @earendil-works/pi-ai@0.80.10 dist/auth/oauth/xai.js (MIT per package metadata; tarball shasum 97e8a4c1a005dbeef193a2074754b173d88c5a78; no LICENSE file packaged)

/**
 * xAI OAuth device-code flow.
 */
import type { OAuthCredentials } from '@earendil-works/pi-ai'
import { pollOAuthDeviceCodeFlow, type PollOAuthDeviceCodeFlowOptions } from './device-code.js'

const XAI_CLIENT_ID = 'b1a00492-073a-47ea-816f-4c329264a828'
const XAI_SCOPE = 'openid profile email offline_access grok-cli:access api:access'
const XAI_DEVICE_CODE_URL = 'https://auth.x.ai/oauth2/device/code'
const XAI_TOKEN_URL = 'https://auth.x.ai/oauth2/token'
const REFRESH_SKEW_MS = 5 * 60 * 1000
const DEFAULT_TOKEN_LIFETIME_SECONDS = 3600

export interface XaiDeviceCodeNotification {
  type: 'device_code'
  userCode: string
  verificationUri: string
  intervalSeconds?: number
  expiresInSeconds?: number
}

export interface XaiLoginCallbacks {
  notify?: (event: XaiDeviceCodeNotification) => void
  onAuth?: (info: { url: string; instructions?: string }) => void
  onProgress?: (message: string) => void
  signal?: AbortSignal
}

interface DeviceCodeResponse {
  deviceCode: string
  userCode: string
  verificationUri: string
  verificationUriComplete?: string
  intervalSeconds?: number
  expiresInSeconds: number
}

interface FormResponseBody {
  [key: string]: unknown
}

interface FormResponse {
  ok: boolean
  status: number
  body: FormResponseBody
}

function requiredString(body: FormResponseBody, field: string): string {
  const value = body[field]
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Invalid xAI OAuth response field: ${field}`)
  }
  return value
}

function positiveNumber(body: FormResponseBody, field: string): number {
  const value = body[field]
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid xAI OAuth response field: ${field}`)
  }
  return value
}

/** Reject non-https verification URIs before opening in the user's browser. */
export function validateVerificationUri(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('Untrusted verification URI in xAI OAuth response')
  }
  if (url.protocol !== 'https:') {
    throw new Error('Untrusted verification URI in xAI OAuth response')
  }
  return url.href
}

async function postForm(
  url: string,
  fields: Record<string, string>,
  signal?: AbortSignal,
): Promise<FormResponse> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(fields),
      ...(signal ? { signal } : {}),
    })
  } catch (error) {
    if (signal?.aborted) {
      throw new Error('Login cancelled')
    }
    throw error
  }

  let body: FormResponseBody
  try {
    const parsed: unknown = await response.json()
    body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as FormResponseBody) : {}
  } catch {
    if (signal?.aborted) {
      throw new Error('Login cancelled')
    }
    throw new Error(`xAI OAuth returned invalid JSON (HTTP ${response.status})`)
  }

  return { ok: response.ok, status: response.status, body }
}

function requestFailure(action: string, response: FormResponse): Error {
  const error = typeof response.body.error === 'string' ? response.body.error : undefined
  const description =
    typeof response.body.error_description === 'string' ? response.body.error_description : undefined
  const detail = [error, description].filter(Boolean).join(': ')
  return new Error(`xAI OAuth ${action} failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`)
}

function parseDeviceCode(body: FormResponseBody): DeviceCodeResponse {
  const interval = body.interval
  const intervalSeconds =
    typeof interval === 'number' && Number.isFinite(interval) && interval > 0 ? interval : undefined
  const verificationUriComplete =
    typeof body.verification_uri_complete === 'string' && body.verification_uri_complete.length > 0
      ? validateVerificationUri(body.verification_uri_complete)
      : undefined

  const parsed: DeviceCodeResponse = {
    deviceCode: requiredString(body, 'device_code'),
    userCode: requiredString(body, 'user_code'),
    verificationUri: validateVerificationUri(requiredString(body, 'verification_uri')),
    expiresInSeconds: positiveNumber(body, 'expires_in'),
  }
  if (verificationUriComplete !== undefined) {
    parsed.verificationUriComplete = verificationUriComplete
  }
  if (intervalSeconds !== undefined) {
    parsed.intervalSeconds = intervalSeconds
  }
  return parsed
}

function credentialsFromTokenResponse(
  body: FormResponseBody,
  previousRefreshToken?: string,
): OAuthCredentials {
  const access = requiredString(body, 'access_token')
  const refresh =
    body.refresh_token === undefined && previousRefreshToken
      ? previousRefreshToken
      : requiredString(body, 'refresh_token')
  const expiresInSeconds =
    body.expires_in === undefined ? DEFAULT_TOKEN_LIFETIME_SECONDS : positiveNumber(body, 'expires_in')

  return {
    access,
    refresh,
    expires: Date.now() + expiresInSeconds * 1000 - REFRESH_SKEW_MS,
  }
}

async function requestDeviceCode(signal?: AbortSignal): Promise<DeviceCodeResponse> {
  const response = await postForm(
    XAI_DEVICE_CODE_URL,
    {
      client_id: XAI_CLIENT_ID,
      scope: XAI_SCOPE,
      referrer: 'pi',
    },
    signal,
  )
  if (!response.ok) {
    throw requestFailure('device authorization', response)
  }
  return parseDeviceCode(response.body)
}

function notifyDeviceCode(callbacks: XaiLoginCallbacks, device: DeviceCodeResponse): void {
  const verificationUri = device.verificationUriComplete ?? device.verificationUri
  const event: XaiDeviceCodeNotification = {
    type: 'device_code',
    userCode: device.userCode,
    verificationUri,
    expiresInSeconds: device.expiresInSeconds,
  }
  if (device.intervalSeconds !== undefined) {
    event.intervalSeconds = device.intervalSeconds
  }

  if (callbacks.notify) {
    callbacks.notify(event)
    return
  }

  callbacks.onAuth?.({
    url: verificationUri,
    instructions: `Enter code ${device.userCode} to sign in with xAI.`,
  })
}

async function pollForTokens(device: DeviceCodeResponse, signal?: AbortSignal): Promise<OAuthCredentials> {
  const pollOptions: PollOAuthDeviceCodeFlowOptions<OAuthCredentials> = {
    expiresInSeconds: device.expiresInSeconds,
    waitBeforeFirstPoll: true,
    poll: async () => {
      const response = await postForm(
        XAI_TOKEN_URL,
        {
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          client_id: XAI_CLIENT_ID,
          device_code: device.deviceCode,
        },
        signal,
      )

      if (response.ok) {
        return { status: 'complete', value: credentialsFromTokenResponse(response.body) }
      }

      const error = response.body.error
      if (error === 'authorization_pending') {
        return { status: 'pending' }
      }
      if (error === 'slow_down') {
        const interval = response.body.interval
        if (typeof interval === 'number') {
          return { status: 'slow_down', intervalSeconds: interval }
        }
        return { status: 'slow_down' }
      }
      if (error === 'access_denied' || error === 'authorization_denied') {
        return { status: 'failed', message: 'xAI device authorization was denied' }
      }
      if (error === 'expired_token') {
        return { status: 'failed', message: 'xAI device code expired' }
      }
      return { status: 'failed', message: requestFailure('device token polling', response).message }
    },
  }
  if (device.intervalSeconds !== undefined) {
    pollOptions.intervalSeconds = device.intervalSeconds
  }
  if (signal) {
    pollOptions.signal = signal
  }
  return pollOAuthDeviceCodeFlow(pollOptions)
}

export async function loginXai(callbacks: XaiLoginCallbacks): Promise<OAuthCredentials> {
  const device = await requestDeviceCode(callbacks.signal)
  notifyDeviceCode(callbacks, device)
  callbacks.onProgress?.('Waiting for xAI device authorization…')
  return pollForTokens(device, callbacks.signal)
}

export async function refreshXaiToken(refreshToken: string, signal?: AbortSignal): Promise<OAuthCredentials> {
  const response = await postForm(
    XAI_TOKEN_URL,
    {
      grant_type: 'refresh_token',
      client_id: XAI_CLIENT_ID,
      refresh_token: refreshToken,
    },
    signal,
  )
  if (!response.ok) {
    throw requestFailure('token refresh', response)
  }
  return credentialsFromTokenResponse(response.body, refreshToken)
}

export const xaiOAuth = {
  name: 'xAI (Grok/X subscription)',
  loginLabel: 'Sign in with SuperGrok or X Premium',
  login: loginXai,
  refresh: (credential: OAuthCredentials, signal?: AbortSignal) => refreshXaiToken(credential.refresh, signal),
  async toAuth(credential: OAuthCredentials): Promise<{ apiKey: string }> {
    return { apiKey: credential.access }
  },
}
