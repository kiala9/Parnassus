import { describe, expect, it } from 'vitest'
import {
  BIBLE_FIELDS,
  DEFAULT_PAGE_CHARS,
  MAX_PAGE_CHARS,
  buildBibleSummary,
  createBibleReadTools,
  runToolLoop,
} from './index.js'
import type {
  AgentToolLoopConfig,
  BibleContent,
  CoveragePolicy,
  ReadResultMeta,
  ToolTrace,
} from './index.js'

describe('progressive disclosure barrel exports', () => {
  it('exports Bible read tools, summary, loop, and public types', () => {
    const bible: BibleContent = {
      storyFrame: '世界设定',
      volumeMap: '卷纲',
      roles: '角色',
      bookRules: '规则',
      pendingHooks: '伏笔',
    }
    const meta: ReadResultMeta = {
      field: 'storyFrame',
      cursorStart: 0,
      cursorEnd: 4,
      originalChars: 4,
      returnedChars: 4,
      complete: true,
    }
    const trace: ToolTrace = {
      rounds: [],
      reads: [{ ...meta }],
      coverage: {},
      cumulativeCharsRead: 4,
      errors: [],
      validations: [{ status: 'pass' }],
    }
    const policy: CoveragePolicy = { requiredFields: ['storyFrame'], minCoverage: 'any-read' }
    const config = { termination: 'text-when-idle' } as AgentToolLoopConfig

    expect(BIBLE_FIELDS).toContain('storyFrame')
    expect(DEFAULT_PAGE_CHARS).toBeGreaterThan(0)
    expect(MAX_PAGE_CHARS).toBeGreaterThan(DEFAULT_PAGE_CHARS)
    expect(buildBibleSummary(bible)).toContain('设定稿概览')
    expect(createBibleReadTools(bible).tools[0]?.name).toBe('read_section')
    expect(typeof runToolLoop).toBe('function')
    expect(trace.reads[0]?.field).toBe('storyFrame')
    expect(policy.minCoverage).toBe('any-read')
    expect(config.termination).toBe('text-when-idle')
  })
})
