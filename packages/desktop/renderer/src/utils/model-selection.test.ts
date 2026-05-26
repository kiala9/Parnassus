import { describe, expect, it } from 'vitest'
import type { ProviderProfile } from '../../../shared/ipc-contract'
import {
  flattenEnabledModels,
  getDefaultModelOption,
  getModelOptionByKey,
  modelSubtitle,
  reasoningEffortsForModel,
  reasoningLabel,
} from './model-selection'

const profiles: ProviderProfile[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'preset',
    presetId: 'openai',
    baseURL: 'https://api.openai.com/v1',
    apiKeySource: 'env',
    apiKeyEnv: 'OPENAI_API_KEY',
    apiKey: '***',
    models: [
      {
        slug: 'gpt-5',
        name: 'GPT-5',
        enabled: true,
        capabilities: ['CTX:400K', '推理'],
        profile: {
          contextTokens: 400000,
          reasoningEfforts: ['minimal', 'low', 'medium', 'high'],
          inputModalities: ['text', 'image'],
          outputModalities: ['text'],
        },
      },
      {
        slug: 'disabled-model',
        name: 'Disabled Model',
        enabled: false,
        capabilities: [],
      },
    ],
    temperature: 0.7,
    isEnabled: true,
  },
  {
    id: 'disabled-provider',
    label: 'Disabled Provider',
    kind: 'custom',
    baseURL: 'https://example.com/v1',
    apiKeySource: 'manual',
    apiKey: '***',
    models: [{ slug: 'hidden', name: 'Hidden', enabled: true, capabilities: [] }],
    temperature: 0.7,
    isEnabled: false,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'preset',
    presetId: 'deepseek',
    baseURL: 'https://api.deepseek.com/v1',
    apiKeySource: 'env',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    apiKey: '***',
    models: [
      {
        slug: 'deepseek-chat',
        name: 'DeepSeek V3',
        enabled: true,
        capabilities: ['CTX:64K'],
        profile: {
          contextTokens: 64000,
          inputModalities: ['text'],
          outputModalities: ['text'],
        },
      },
    ],
    temperature: 0.7,
    isEnabled: true,
  },
]

describe('model-selection helpers', () => {
  it('flattens only enabled models from enabled providers', () => {
    expect(flattenEnabledModels(profiles).map((option) => option.key)).toEqual([
      'openai::gpt-5',
      'deepseek::deepseek-chat',
    ])
  })

  it('returns the deterministic default model option', () => {
    expect(getDefaultModelOption(profiles)?.key).toBe('openai::gpt-5')
  })

  it('finds model options by key', () => {
    expect(getModelOptionByKey(profiles, 'deepseek::deepseek-chat')?.model.name).toBe('DeepSeek V3')
    expect(getModelOptionByKey(profiles, 'openai::missing')).toBeNull()
  })

  it('formats subtitle from provider and context profile', () => {
    const [option] = flattenEnabledModels(profiles)
    expect(modelSubtitle(option!)).toBe('OpenAI · 400K ctx')
  })

  it('uses profile efforts and labels reasoning options', () => {
    const [reasoning, plain] = flattenEnabledModels(profiles)
    expect(reasoningEffortsForModel(reasoning)).toEqual(['minimal', 'low', 'medium', 'high'])
    expect(reasoningEffortsForModel(plain)).toEqual([])
    expect(reasoningLabel('minimal')).toBe('Minimal')
    expect(reasoningLabel('default')).toBe('Default')
    expect(reasoningLabel('medium')).toBe('Medium')
    expect(reasoningLabel('max')).toBe('Max')
  })

  it('infers OpenCode DeepSeek V4 reasoning tiers when persisted profile data is missing', () => {
    const [, plain] = flattenEnabledModels([
      {
        id: 'custom-first',
        label: 'Custom First',
        kind: 'custom',
        baseURL: 'https://example.test/v1',
        apiKeySource: 'manual',
        apiKey: '***',
        models: [{ slug: 'plain', name: 'Plain', enabled: true, capabilities: [] }],
        temperature: 0.7,
        isEnabled: true,
      },
      {
        id: 'opencode-go',
        label: 'OpenCode Go',
        kind: 'preset',
        presetId: 'opencode-go',
        baseURL: 'https://opencode.ai/zen/go/v1',
        apiKeySource: 'env',
        apiKeyEnv: 'OPENCODE_API_KEY',
        apiKey: '***',
        models: [
          {
            slug: 'deepseek-v4-pro',
            name: 'DeepSeek V4 Pro',
            enabled: true,
            capabilities: ['推理'],
          },
        ],
        temperature: 0.7,
        isEnabled: true,
      },
    ])

    expect(reasoningEffortsForModel(plain)).toEqual(['default', 'low', 'medium', 'high', 'max'])
  })
})
