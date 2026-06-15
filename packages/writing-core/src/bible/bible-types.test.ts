import { describe, expect, it } from 'vitest'
import { BIBLE_FIELDS } from './bible-types'
import type {
  BibleContent,
  CoveragePolicy,
  ReadResultMeta,
  ToolTrace,
  ValidationResult,
} from './bible-types'

describe('Bible progressive disclosure types', () => {
  it('defines the canonical Bible field order', () => {
    const content: BibleContent = {
      storyFrame: '世界设定',
      volumeMap: '卷纲',
      roles: '角色',
      bookRules: '规则',
      pendingHooks: '伏笔',
    }

    expect(BIBLE_FIELDS).toEqual([
      'storyFrame',
      'volumeMap',
      'roles',
      'bookRules',
      'pendingHooks',
    ])
    expect(BIBLE_FIELDS.map((field) => content[field])).toEqual([
      '世界设定',
      '卷纲',
      '角色',
      '规则',
      '伏笔',
    ])
  })

  it('captures read trace, coverage policy, and validation result shapes', () => {
    const meta: ReadResultMeta = {
      field: 'volumeMap',
      cursorStart: 0,
      cursorEnd: 120,
      originalChars: 420,
      returnedChars: 120,
      complete: false,
      nextCursor: 120,
    }
    const trace: ToolTrace = {
      rounds: [
        {
          index: 1,
          assistantContentLength: 0,
          toolCalls: [{ name: 'read_section', id: 'call-1', args: { field: 'volumeMap' } }],
          toolResults: [{ name: 'read_section', ok: true, meta }],
        },
      ],
      reads: [{ ...meta }],
      coverage: {
        volumeMap: {
          charsRead: 120,
          totalChars: 420,
          pagesRead: 1,
          totalPages: 4,
          complete: false,
        },
      },
      cumulativeCharsRead: 120,
      errors: [],
      validations: [],
    }
    const policy: CoveragePolicy = {
      requiredFields: ['volumeMap'],
      minCoverage: 'all-pages',
      allowSummaryOnly: false,
      maxCumulativeChars: 8000,
    }
    const validation: ValidationResult = { status: 'nudge', message: 'read volumeMap' }

    expect(trace.coverage.volumeMap?.complete).toBe(false)
    expect(policy.requiredFields).toEqual(['volumeMap'])
    expect(validation.status).toBe('nudge')
  })
})
