// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { OauthAuthSection } from './OauthAuthSection'
import type { ProviderProfile } from '../../../../shared/ipc-contract'

afterEach(cleanup)

const noTokenProfile = {
  id: 'anthropic',
  oauthTokenRef: undefined,
  useOauth: false,
} as unknown as ProviderProfile

describe('OauthAuthSection provider-aware copy', () => {
  it('anthropic preset shows Claude Pro/Max copy, not ChatGPT', () => {
    render(
      <OauthAuthSection
        profile={noTokenProfile}
        oauthProviderKey="anthropic"
        onUseOauthChange={vi.fn()}
      />,
    )
    expect(screen.getByText(/Claude Pro/)).toBeInTheDocument()
    expect(screen.queryByText(/ChatGPT/)).toBeNull()
  })

  it('openai-codex preset keeps the ChatGPT/Codex copy', () => {
    render(
      <OauthAuthSection
        profile={{ ...noTokenProfile, id: 'openai' } as unknown as ProviderProfile}
        oauthProviderKey="openai-codex"
        onUseOauthChange={vi.fn()}
      />,
    )
    expect(screen.getByText(/ChatGPT Plus/)).toBeInTheDocument()
  })
})
