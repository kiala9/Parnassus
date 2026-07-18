import { afterEach, describe, expect, it, vi } from 'vitest'
import { refreshXaiToken, validateVerificationUri } from './xai-oauth.js'
import { createXaiAdapter } from '../../adapters.js'

describe('xai-oauth', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('validateVerificationUri rejects non-https URIs', () => {
    expect(() => validateVerificationUri('http://auth.x.ai/device')).toThrow(/Untrusted verification URI/)
    expect(validateVerificationUri('https://auth.x.ai/device')).toBe('https://auth.x.ai/device')
  })

  it('refresh preserves refresh_token when omitted from response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'new-access',
        expires_in: 3600,
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const creds = await refreshXaiToken('existing-refresh')
    expect(creds.refresh).toBe('existing-refresh')
    expect(creds.access).toBe('new-access')
    expect(creds.expires).toBeGreaterThan(Date.now())
  })

  it('createXaiAdapter().login forwards notify device-code progress then returns credentials', async () => {
    vi.useFakeTimers()
    let call = 0
    const fetchMock = vi.fn(async (url: string) => {
      call += 1
      if (String(url).includes('/device/code')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            device_code: 'dev-1',
            user_code: 'ABCD-1234',
            verification_uri: 'https://auth.x.ai/device',
            expires_in: 600,
            interval: 1,
          }),
        }
      }
      // First token poll pending, second completes (after waitBeforeFirstPoll).
      if (call === 2) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: 'authorization_pending' }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'xai-access',
          refresh_token: 'xai-refresh',
          expires_in: 3600,
        }),
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const notify = vi.fn()
    const onAuth = vi.fn()
    const loginPromise = createXaiAdapter().login({
      onAuth,
      onPrompt: async () => '',
      notify,
    })

    await vi.advanceTimersByTimeAsync(1100)
    await vi.advanceTimersByTimeAsync(1100)
    const creds = await loginPromise

    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'device_code',
        userCode: 'ABCD-1234',
        verificationUri: 'https://auth.x.ai/device',
      }),
    )
    expect(onAuth).not.toHaveBeenCalled()
    expect(creds.access).toBe('xai-access')
    expect(creds.refresh).toBe('xai-refresh')
  })
})
