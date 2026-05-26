// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { ProviderDetail } from './ProviderDetail'

afterEach(() => {
  cleanup()
})

const customProfile = {
  id: 'c1', label: 'My LLM', kind: 'custom', baseURL: 'https://x.test/v1',
  apiKeySource: 'manual', apiKey: '***', models: [],
  temperature: 0.7, isEnabled: true,
  lastTest: { at: new Date().toISOString(), ok: true, latencyMs: 178 },
} as any
const presetProfile = {
  id: 'openai-uuid', label: 'OpenAI', kind: 'preset', presetId: 'openai',
  baseURL: 'https://api.openai.com/v1', apiKeySource: 'env', apiKeyEnv: 'OPENAI_API_KEY',
  apiKey: '', models: [], temperature: 0.7, isEnabled: true,
} as any
const openaiPreset = {
  id: 'openai', label: 'OpenAI', baseURL: 'https://api.openai.com/v1',
  envVar: 'OPENAI_API_KEY', letter: 'O', tone: '#fff', defaultModels: [],
}

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: [customProfile, presetProfile],
    presets: [openaiPreset],
    update: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    test: vi.fn(async () => ({ ok: true, latencyMs: 100 })),
    testDraft: vi.fn(async () => ({ ok: true, latencyMs: 100 })),
  }),
}))

vi.mock('./ProviderModelsCard', () => ({
  ProviderModelsCard: () => <div data-testid="models-card">models</div>,
}))

describe('ProviderDetail', () => {
  it('renders custom provider header with avatar derived from label', () => {
    render(<ProviderDetail providerId="c1" />)
    // There are multiple elements containing 'My LLM' (header + label input), so get the header name
    const headerName = document.querySelector('.prov-header-name')
    expect(headerName).toHaveTextContent('My LLM')
  })

  it('shows delete button for custom only', () => {
    const { rerender } = render(<ProviderDetail providerId="c1" />)
    expect(screen.queryByText('删除')).not.toBeNull()
    rerender(<ProviderDetail providerId="openai-uuid" />)
    expect(screen.queryByText('删除')).toBeNull()
  })

  it('shows env var radio with env name when preset.envVar is set', () => {
    render(<ProviderDetail providerId="openai-uuid" />)
    expect(screen.getByText(/OPENAI_API_KEY/)).toBeInTheDocument()
  })

  it('renders empty state if providerId is null', () => {
    render(<ProviderDetail providerId={null} />)
    expect(screen.getByText(/未选中/)).toBeInTheDocument()
  })
})
