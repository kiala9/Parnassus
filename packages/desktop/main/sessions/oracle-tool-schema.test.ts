import { describe, expect, it } from 'vitest'
import { ORCHESTRATOR_TOOLS } from './orchestrator-tools'
import {
  OracleBoardSchema,
  OracleInputSchema,
  OracleIntentSchema,
  OraclePlatformSchema,
  OracleTimeWindowSchema,
} from '@muses/writing-contracts'
import {
  activeBookOracleContextFromSummary,
  buildOracleInputFromToolArgs,
} from '../oracle/oracle-input-from-tool'

describe('ORCHESTRATOR_TOOLS oracle schema (#99245 / #99329 / #99902 / #99930)', () => {
  function oracleProps(): Record<string, { enum?: string[]; description?: string; type?: string }> {
    const tool = ORCHESTRATOR_TOOLS.find((t) => t.name === 'oracle')
    expect(tool).toBeTruthy()
    return (tool!.parameters as {
      properties?: Record<string, { enum?: string[]; description?: string; type?: string }>
    }).properties!
  }

  it('platform/board/timeWindow/intent/language enums match contracts', () => {
    const props = oracleProps()
    expect(props.platform?.enum).toEqual([...OraclePlatformSchema.options])
    expect(props.board?.enum).toEqual([...OracleBoardSchema.options])
    expect(props.timeWindow?.enum).toEqual([...OracleTimeWindowSchema.options])
    expect(props.intent?.enum).toEqual([...OracleIntentSchema.options])
    expect(props.language?.enum).toEqual(['zh', 'en'])
    expect(props.genre?.type).toBe('string')
    expect(props.bookId?.type).toBe('string')
  })

  it('full tool argument parses via OracleInputSchema', () => {
    const full = {
      query: '番茄 玄幻',
      platform: 'tomato' as const,
      board: 'bestseller' as const,
      timeWindow: 'week' as const,
      genre: '玄幻',
      intent: 'topic_scan' as const,
      language: 'zh' as const,
      bookId: 'book-1',
    }
    const parsed = OracleInputSchema.parse(full)
    expect(parsed).toMatchObject(full)
  })

  it('model-valid enum combos parse against OracleInputSchema', () => {
    for (const platform of OraclePlatformSchema.options) {
      for (const board of OracleBoardSchema.options) {
        for (const timeWindow of OracleTimeWindowSchema.options) {
          const parsed = OracleInputSchema.parse({
            query: '番茄 玄幻',
            platform,
            board,
            timeWindow,
          })
          expect(parsed.platform).toBe(platform)
          expect(parsed.board).toBe(board)
          expect(parsed.timeWindow).toBe(timeWindow)
        }
      }
    }
  })

  it('injects active-book bookId/genre when omitted; scratch stays valid', () => {
    const withBook = buildOracleInputFromToolArgs(
      { query: '扫榜' },
      activeBookOracleContextFromSummary({ bookId: 'b-9', genre: '都市' }),
    )
    expect(withBook.bookId).toBe('b-9')
    expect(withBook.genre).toBe('都市')

    const scratch = buildOracleInputFromToolArgs({ query: '扫榜' }, null)
    expect(scratch.bookId).toBeUndefined()
    expect(OracleInputSchema.parse(scratch).query).toBe('扫榜')

    const explicit = buildOracleInputFromToolArgs(
      { query: '扫榜', bookId: 'keep-me', genre: '玄幻' },
      { id: 'b-9', genre: '都市' },
    )
    expect(explicit.bookId).toBe('keep-me')
    expect(explicit.genre).toBe('玄幻')
  })
})
