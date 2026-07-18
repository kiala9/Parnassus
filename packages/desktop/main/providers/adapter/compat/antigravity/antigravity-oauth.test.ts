import { describe, expect, it, vi } from 'vitest'
import {
  antigravityOAuthProvider,
  antigravityToRequestAuth,
  refreshAntigravityToken,
} from './antigravity-oauth.js'

describe('antigravity-oauth', () => {
  it('refresh preserves projectId through token rotation', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'new-access',
        expires_in: 3600,
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const refreshed = await refreshAntigravityToken('refresh-token', 'project-abc')
    expect(refreshed.projectId).toBe('project-abc')
    expect(refreshed.refresh).toBe('refresh-token')
    expect(refreshed.access).toBe('new-access')

    vi.unstubAllGlobals()
  })

  it('toRequestAuth serializes token and projectId as JSON', () => {
    const json = antigravityToRequestAuth({
      refresh: 'r',
      access: 'access-token',
      expires: Date.now() + 60_000,
      projectId: 'proj-123',
    })
    expect(JSON.parse(json)).toEqual({ token: 'access-token', projectId: 'proj-123' })
    expect(antigravityOAuthProvider.getApiKey({
      refresh: 'r',
      access: 'access-token',
      expires: Date.now() + 60_000,
      projectId: 'proj-123',
    })).toBe(json)
  })
})
