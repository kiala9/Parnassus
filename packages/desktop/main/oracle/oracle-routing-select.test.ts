import { describe, expect, it } from 'vitest'
import { selectExplicitOracleRouting } from './oracle-routing-select'

describe('selectExplicitOracleRouting (#100047 / #100083)', () => {
  it('returns undefined when models exist but none is primary', () => {
    expect(
      selectExplicitOracleRouting({
        agents: {
          oracle: {
            models: [
              { provider: 'openai', model: 'gpt-5', temperature: 0.5, primary: false },
            ],
          },
        },
        defaults: { temperature: 0.7, maxTokens: 2048 },
      }),
    ).toBeUndefined()
  })

  it('inherits defaults.maxTokens when primary omits maxTokens', () => {
    const r = selectExplicitOracleRouting({
      agents: {
        oracle: {
          models: [
            {
              provider: 'deepseek',
              model: 'deepseek-chat',
              temperature: 0.3,
              primary: true,
            },
          ],
        },
      },
      defaults: { temperature: 0.7, maxTokens: 1536 },
    })
    expect(r).toEqual({
      provider: 'deepseek',
      model: 'deepseek-chat',
      temperature: 0.3,
      maxTokens: 1536,
    })
  })

  it('carries retries and reasoningEffort from primary ModelRoute', () => {
    const r = selectExplicitOracleRouting({
      agents: {
        oracle: {
          models: [
            {
              provider: 'deepseek',
              model: 'deepseek-chat',
              temperature: 0.2,
              primary: true,
              maxTokens: 512,
              retries: { max: 2, on: 'timeout' },
              reasoningEffort: 'high',
            },
          ],
        },
      },
      defaults: { temperature: 0.7, maxTokens: 9999 },
    })
    expect(r?.maxTokens).toBe(512)
    expect(r?.retries).toEqual({ max: 2, on: 'timeout' })
    expect(r?.reasoningEffort).toBe('high')
  })
})
