import { describe, expect, it } from 'vitest'
import { computePlanState } from '../plan-state'
import type { OutlineDocument } from '@muses/writing-contracts'

const baseDoc: OutlineDocument = {
  schemaVersion: 1,
  metadata: { bookTitle: 'Book', bookId: 'b1' },
  nodes: {
    'n-ch1': {
      id: 'n-ch1',
      type: 'chapter',
      title: 'Chapter 1',
      version: 2,
      activePlanId: 'p-ch1',
    } as any,
  },
  plans: {
    'p-ch1': {
      id: 'p-ch1',
      nodeId: 'n-ch1',
      status: 'approved',
      derivedFromNodeVersion: 2,
    } as any,
  },
} as any

describe('computePlanState', () => {
  it('returns approved when plan is approved and version matches', () => {
    expect(computePlanState(baseDoc, 'n-ch1')).toBe('approved')
  })

  it('returns stale when plan.status is stale', () => {
    const doc = {
      ...baseDoc,
      plans: {
        'p-ch1': {
          ...baseDoc.plans['p-ch1'],
          status: 'stale',
        },
      },
    } as any
    expect(computePlanState(doc, 'n-ch1')).toBe('stale')
  })

  it('returns stale when plan is approved but outline version is newer than derivedFromNodeVersion', () => {
    const doc = {
      ...baseDoc,
      plans: {
        'p-ch1': {
          ...baseDoc.plans['p-ch1'],
          derivedFromNodeVersion: 1, // older than node version 2
        },
      },
    } as any
    expect(computePlanState(doc, 'n-ch1')).toBe('stale')
  })

  it('returns draft when plan is draft', () => {
    const doc = {
      ...baseDoc,
      plans: {
        'p-ch1': {
          ...baseDoc.plans['p-ch1'],
          status: 'draft',
        },
      },
    } as any
    expect(computePlanState(doc, 'n-ch1')).toBe('draft')
  })

  it('returns none when doc is null or nodeId is missing', () => {
    expect(computePlanState(null, 'n-ch1')).toBe('none')
    expect(computePlanState(baseDoc, 'n-missing')).toBe('none')
  })

  it('returns none when node has no activePlanId or plan is missing', () => {
    const doc = {
      ...baseDoc,
      nodes: {
        'n-ch1': {
          ...baseDoc.nodes['n-ch1'],
          activePlanId: undefined,
        },
      },
    } as any
    expect(computePlanState(doc, 'n-ch1')).toBe('none')
  })
})
