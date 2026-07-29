import { describe, it, expect } from 'vitest'
import { computeDiffStats, checkHarness } from './bookbible-diff'
import type {
  BookBibleDraftContent,
  BookBibleDraftContentV1,
  BookBibleDraftContentV2,
} from './ipc-contract'

function makeContent(
  overrides: Partial<BookBibleDraftContentV1> = {},
): BookBibleDraftContentV1 {
  return {
    storyFrame: '',
    volumeMap: '',
    roles: '',
    bookRules: '',
    pendingHooks: '',
    ...overrides,
  }
}

function makeV2Content(
  overrides: Partial<BookBibleDraftContentV2> = {},
): BookBibleDraftContentV2 {
  return {
    schemaVersion: 2,
    story_frame: '故事框架 V2',
    volume_map: '卷纲 V2',
    codex_entries: [
      {
        id: 'codex:glossary:lingmai',
        kind: 'glossary',
        name: '灵脉',
        data: { fields: { definition: '旧定义' } },
      },
    ],
    pending_hooks: '伏笔 V2',
    ...overrides,
  }
}

describe('computeDiffStats', () => {
  it('all zero for identical content', () => {
    const a = makeContent({ roles: '甲乙丙' })
    const b = makeContent({ roles: '甲乙丙' })
    expect(computeDiffStats(a, b)).toEqual([
      { field: 'storyFrame', added: 0, removed: 0 },
      { field: 'volumeMap', added: 0, removed: 0 },
      { field: 'roles', added: 0, removed: 0 },
      { field: 'bookRules', added: 0, removed: 0 },
      { field: 'pendingHooks', added: 0, removed: 0 },
    ])
  })

  it('parent empty / child has content → all added per field', () => {
    const parent = makeContent()
    const child = makeContent({ roles: 'abc', bookRules: 'xy' })
    const stats = computeDiffStats(parent, child)
    expect(stats.find((s) => s.field === 'roles')).toEqual({
      field: 'roles',
      added: 3,
      removed: 0,
    })
    expect(stats.find((s) => s.field === 'bookRules')).toEqual({
      field: 'bookRules',
      added: 2,
      removed: 0,
    })
    expect(stats.find((s) => s.field === 'storyFrame')).toEqual({
      field: 'storyFrame',
      added: 0,
      removed: 0,
    })
  })

  it('single field changed, others zero', () => {
    const parent = makeContent({ roles: 'abc', bookRules: 'fixed' })
    const child = makeContent({ roles: 'abcdef', bookRules: 'fixed' })
    const stats = computeDiffStats(parent, child)
    expect(stats.find((s) => s.field === 'roles')).toEqual({
      field: 'roles',
      added: 3,
      removed: 0,
    })
    expect(stats.find((s) => s.field === 'bookRules')).toEqual({
      field: 'bookRules',
      added: 0,
      removed: 0,
    })
  })

  it('multi-field changes accumulate per field', () => {
    const parent = makeContent({ roles: 'aaa', bookRules: 'bbb' })
    const child = makeContent({ roles: 'aaab', bookRules: 'b' })
    const stats = computeDiffStats(parent, child)
    expect(stats.find((s) => s.field === 'roles')).toEqual({
      field: 'roles',
      added: 1,
      removed: 0,
    })
    expect(stats.find((s) => s.field === 'bookRules')).toEqual({
      field: 'bookRules',
      added: 0,
      removed: 2,
    })
  })

  it('pure-Chinese char-level diff', () => {
    const parent = makeContent({ roles: '角色立 flag 不强' })
    const child = makeContent({ roles: '角色立 flag 充足' })
    const stats = computeDiffStats(parent, child)
    const r = stats.find((s) => s.field === 'roles')!
    expect(r.added).toBe(2)
    expect(r.removed).toBe(2)
  })

  it('diffs the exact five V2 sections including synopsis and canonical Codex JSON', () => {
    const parent = makeV2Content()
    const child = makeV2Content({
      codex_entries: [
        {
          id: 'codex:glossary:lingmai',
          kind: 'glossary',
          name: '灵脉',
          data: { fields: { definition: '更新后的定义' } },
        },
      ],
    })
    const stats = computeDiffStats(parent, child)

    expect(stats.map((entry) => entry.field)).toEqual([
      'synopsis',
      'storyFrame',
      'volumeMap',
      'codexEntries',
      'pendingHooks',
    ])
    expect(stats.find((entry) => entry.field === 'codexEntries')).toEqual({
      field: 'codexEntries',
      added: expect.any(Number),
      removed: expect.any(Number),
    })
    expect(
      stats.find((entry) => entry.field === 'codexEntries')!.added
      + stats.find((entry) => entry.field === 'codexEntries')!.removed,
    ).toBeGreaterThan(0)
  })

  it('rejects cross-version diffing instead of projecting legacy ghosts', () => {
    expect(() => computeDiffStats(makeContent(), makeV2Content())).toThrow(
      /Foundation version mismatch/,
    )
  })
})

describe('checkHarness', () => {
  it('0 fields changed → fail with reason "未修改任何字段"', () => {
    const stats = computeDiffStats(makeContent(), makeContent())
    expect(checkHarness(stats)).toEqual({
      passed: false,
      reason: '未修改任何字段',
    })
  })

  it('1 field added=49 → fail (threshold 50)', () => {
    const stats = [
      { field: 'roles' as const, added: 49, removed: 0 },
      { field: 'storyFrame' as const, added: 0, removed: 0 },
      { field: 'volumeMap' as const, added: 0, removed: 0 },
      { field: 'bookRules' as const, added: 0, removed: 0 },
      { field: 'pendingHooks' as const, added: 0, removed: 0 },
    ]
    const r = checkHarness(stats)
    expect(r.passed).toBe(false)
    expect(r.reason).toMatch(/49 < 50/)
  })

  it('1 field added=50 → pass', () => {
    const stats = [
      { field: 'roles' as const, added: 50, removed: 0 },
      { field: 'storyFrame' as const, added: 0, removed: 0 },
      { field: 'volumeMap' as const, added: 0, removed: 0 },
      { field: 'bookRules' as const, added: 0, removed: 0 },
      { field: 'pendingHooks' as const, added: 0, removed: 0 },
    ]
    expect(checkHarness(stats)).toEqual({ passed: true })
  })

  it('1 field added=247 removed=123 → pass (max=370)', () => {
    const stats = [
      { field: 'roles' as const, added: 247, removed: 123 },
      { field: 'storyFrame' as const, added: 0, removed: 0 },
      { field: 'volumeMap' as const, added: 0, removed: 0 },
      { field: 'bookRules' as const, added: 0, removed: 0 },
      { field: 'pendingHooks' as const, added: 0, removed: 0 },
    ]
    expect(checkHarness(stats)).toEqual({ passed: true })
  })

  it('multiple fields all <50 (each added=10) → fail', () => {
    const stats = [
      { field: 'storyFrame' as const, added: 10, removed: 0 },
      { field: 'volumeMap' as const, added: 10, removed: 0 },
      { field: 'roles' as const, added: 10, removed: 0 },
      { field: 'bookRules' as const, added: 10, removed: 0 },
      { field: 'pendingHooks' as const, added: 10, removed: 0 },
    ]
    const r = checkHarness(stats)
    expect(r.passed).toBe(false)
    expect(r.reason).toMatch(/10 < 50/)
  })

  it('multiple fields with at least one ≥50 → pass', () => {
    const stats = [
      { field: 'roles' as const, added: 247, removed: 0 },
      { field: 'bookRules' as const, added: 5, removed: 0 },
      { field: 'storyFrame' as const, added: 0, removed: 0 },
      { field: 'volumeMap' as const, added: 0, removed: 0 },
      { field: 'pendingHooks' as const, added: 0, removed: 0 },
    ]
    expect(checkHarness(stats)).toEqual({ passed: true })
  })
})
