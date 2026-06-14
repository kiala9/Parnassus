import { describe, it, expect } from 'vitest'
import { normalizeBookBibleDraft } from '../bookbible-draft-store.js'

describe('normalizeBookBibleDraft', () => {
  const sampleContent = {
    storyFrame: 'story',
    volumeMap: 'volumes',
    roles: 'roles',
    bookRules: 'rules',
    pendingHooks: 'hooks',
  }

  it('converts legacy flat draft (no revisions) to single-revision draft', () => {
    const legacy = {
      index: 1,
      architectOutput: sampleContent,
      auditReport: null,
      status: 'pending' as const,
      createdAt: '2026-06-14T00:00:00Z',
    }

    const result = normalizeBookBibleDraft(legacy)

    expect(result.revisions).toHaveLength(1)
    expect(result.revisions?.[0]?.version).toBe(1)
    expect(result.revisions?.[0]?.content).toEqual(sampleContent)
    expect(result.revisions?.[0]?.source).toBe('architect')
    expect(result.revisions?.[0]?.label).toBe('初稿')
    expect(result.activeRevision).toBe(1)
  })

  it('preserves auditReport in revision when present', () => {
    const legacy = {
      index: 2,
      architectOutput: sampleContent,
      auditReport: { passed: true, totalScore: 85, dimensions: [], overallFeedback: 'ok' },
      status: 'audited' as const,
      createdAt: '2026-06-14T00:00:00Z',
    }

    const result = normalizeBookBibleDraft(legacy)

    expect(result.revisions?.[0]?.auditReport).toEqual(legacy.auditReport)
  })

  it('normalizes legacy manual-edit child as single-revision draft', () => {
    const legacy = {
      index: 3,
      architectOutput: sampleContent,
      auditReport: null,
      status: 'manual-edit' as const,
      createdAt: '2026-06-14T00:00:00Z',
      parentIndex: 1,
    }

    const result = normalizeBookBibleDraft(legacy)

    expect(result.revisions).toHaveLength(1)
    expect(result.revisions?.[0]?.source).toBe('manual')
    expect(result.parentIndex).toBe(1)
  })

  it('passes through already-normalized draft unchanged', () => {
    const normalized = {
      index: 4,
      revisions: [{
        version: 1,
        label: '初稿',
        content: sampleContent,
        createdAt: '2026-06-14T00:00:00Z',
        source: 'architect' as const,
      }],
      activeRevision: 1,
      architectOutput: sampleContent,
      auditReport: null,
      status: 'pending' as const,
      createdAt: '2026-06-14T00:00:00Z',
    }

    const result = normalizeBookBibleDraft(normalized)

    expect(result.revisions).toEqual(normalized.revisions)
    expect(result.activeRevision).toBe(1)
  })

  it('derives legacy projection from active revision', () => {
    const draft = {
      index: 5,
      revisions: [
        {
          version: 1,
          label: '初稿',
          content: sampleContent,
          createdAt: '2026-06-14T00:00:00Z',
          source: 'architect' as const,
        },
        {
          version: 2,
          label: '修改版',
          content: { ...sampleContent, storyFrame: 'updated story' },
          createdAt: '2026-06-14T01:00:00Z',
          source: 'manual' as const,
          baseRevision: 1,
          auditReport: {
            passed: true,
            totalScore: 90,
            dimensions: [],
            overallFeedback: 'better',
          },
        },
      ],
      activeRevision: 2,
      architectOutput: sampleContent,
      auditReport: null,
      status: 'pending' as const,
      createdAt: '2026-06-14T00:00:00Z',
    }

    const result = normalizeBookBibleDraft(draft)

    expect(result.architectOutput.storyFrame).toBe('updated story')
    expect(result.auditReport?.totalScore).toBe(90)
    expect(result.status).toBe('audited')
  })
})
