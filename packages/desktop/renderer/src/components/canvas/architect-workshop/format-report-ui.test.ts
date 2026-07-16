// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { stableContentHash, type BookBibleFormatReport } from '@muses/writing-formats'
import {
  describeAcceptFormatFailure,
  pickAcceptFormatRepairField,
  seedEditableFromAcceptFormatReport,
} from './format-report-ui'

function report(overrides: {
  status?: BookBibleFormatReport['status']
  hooks?: BookBibleFormatReport['pendingHooks']['status']
  volume?: BookBibleFormatReport['volumeMap']['status']
}): BookBibleFormatReport {
  const hooksStatus = overrides.hooks ?? 'valid'
  const volumeStatus = overrides.volume ?? 'valid'
  return {
    status: overrides.status ?? (
      volumeStatus === 'invalid' || hooksStatus === 'invalid'
        ? 'invalid'
        : volumeStatus === 'needs_input' || hooksStatus === 'needs_input'
          ? 'needs_input'
          : 'valid'
    ),
    pendingHooks: {
      section: 'pending_hooks',
      status: hooksStatus,
      ...(hooksStatus === 'valid' || hooksStatus === 'repaired'
        ? { document: [], canonical: '' }
        : { originalSource: 'hooks' }),
      diagnostics: [],
      sourceMap: { contentHash: 'h', entries: [] },
      operations: [],
      beforeHash: 'h',
      afterHash: 'h',
    } as BookBibleFormatReport['pendingHooks'],
    volumeMap: {
      section: 'volume_map',
      status: volumeStatus,
      ...(volumeStatus === 'valid' || volumeStatus === 'repaired'
        ? { document: { volumes: [], pacingPrinciples: [] }, canonical: '' }
        : { originalSource: 'volume' }),
      diagnostics: [],
      sourceMap: { contentHash: 'v', entries: [] },
      operations: [],
      beforeHash: 'v',
      afterHash: 'v',
    } as BookBibleFormatReport['volumeMap'],
  }
}

describe('describeAcceptFormatFailure', () => {
  it('uses 待补全 for needs_input and 格式无效 for invalid by section', () => {
    expect(describeAcceptFormatFailure(
      report({ volume: 'needs_input' }),
      'volumeMap',
    )).toBe('卷纲格式待补全')
    expect(describeAcceptFormatFailure(
      report({ volume: 'invalid' }),
      'volumeMap',
    )).toBe('卷纲格式无效')
    expect(describeAcceptFormatFailure(
      report({ hooks: 'needs_input' }),
      'pendingHooks',
    )).toBe('伏笔格式待补全')
    expect(describeAcceptFormatFailure(
      report({ hooks: 'invalid' }),
      'pendingHooks',
    )).toBe('伏笔格式无效')
  })

  it('prefers the accepting section when both are blocked', () => {
    const both = report({ hooks: 'invalid', volume: 'needs_input' })
    expect(describeAcceptFormatFailure(both, 'pendingHooks')).toBe('伏笔格式无效')
    expect(describeAcceptFormatFailure(both, 'volumeMap')).toBe('卷纲格式待补全')
  })
})

describe('pickAcceptFormatRepairField', () => {
  it('prefers volumeMap when blocked, else pendingHooks', () => {
    expect(pickAcceptFormatRepairField(report({ volume: 'needs_input' }))).toBe('volumeMap')
    expect(pickAcceptFormatRepairField(report({ hooks: 'invalid' }))).toBe('pendingHooks')
    expect(pickAcceptFormatRepairField(
      report({ volume: 'needs_input', hooks: 'invalid' }),
    )).toBe('volumeMap')
    expect(pickAcceptFormatRepairField(report({}))).toBeNull()
  })
})

describe('seedEditableFromAcceptFormatReport', () => {
  it('seeds blocked field from originalSource when live raw does not match report hashes', () => {
    const live = '---VOLUME---\nlive canonical'
    const proposed = '无法归属的序言\n---VOLUME---\nproposed'
    const proposedHash = stableContentHash(proposed)
    const content = {
      storyFrame: 's',
      volumeMap: live,
      roles: 'r',
      bookRules: 'b',
      pendingHooks: 'h',
    }
    const seeded = seedEditableFromAcceptFormatReport(
      content,
      {
        status: 'needs_input',
        pendingHooks: {
          section: 'pending_hooks',
          status: 'valid',
          document: [],
          canonical: 'h',
          diagnostics: [],
          sourceMap: { contentHash: stableContentHash('h'), entries: [] },
          operations: [],
          beforeHash: stableContentHash('h'),
          afterHash: stableContentHash('h'),
        },
        volumeMap: {
          section: 'volume_map',
          status: 'needs_input',
          originalSource: proposed,
          diagnostics: [{ code: 'volume.preamble', message: '无法归属的序言' }],
          sourceMap: { contentHash: proposedHash, entries: [] },
          operations: [],
          beforeHash: proposedHash,
          afterHash: proposedHash,
        },
      } as BookBibleFormatReport,
      'volumeMap',
    )
    expect(seeded.volumeMap).toBe(proposed)
    expect(seeded.storyFrame).toBe('s')
  })

  it('is a no-op when live raw already matches the report', () => {
    const live = '无法归属的序言\nlegacy'
    const hash = stableContentHash(live)
    const content = {
      storyFrame: 's',
      volumeMap: live,
      roles: 'r',
      bookRules: 'b',
      pendingHooks: 'h',
    }
    const next = seedEditableFromAcceptFormatReport(
      content,
      {
        status: 'needs_input',
        pendingHooks: {
          section: 'pending_hooks',
          status: 'valid',
          document: [],
          canonical: 'h',
          diagnostics: [],
          sourceMap: { contentHash: stableContentHash('h'), entries: [] },
          operations: [],
          beforeHash: stableContentHash('h'),
          afterHash: stableContentHash('h'),
        },
        volumeMap: {
          section: 'volume_map',
          status: 'needs_input',
          originalSource: live,
          diagnostics: [],
          sourceMap: { contentHash: hash, entries: [] },
          operations: [],
          beforeHash: hash,
          afterHash: hash,
        },
      } as BookBibleFormatReport,
      'volumeMap',
    )
    expect(next).toEqual(content)
  })
})
