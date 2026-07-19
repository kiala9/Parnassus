// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { stableContentHash, type BookBibleFormatReport } from '@muses/writing-formats'
import {
  describeAcceptFormatFailure,
  formatReportMatchesContent,
  formatReportTouchesContent,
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

  it('includes V2 Story Frame and Codex format blocks', () => {
    expect(pickAcceptFormatRepairField({
      ...report({}),
      storyFrame: blockedSection('story_frame', 'story raw', 'needs_input'),
    })).toBe('storyFrame')
    expect(pickAcceptFormatRepairField({
      ...report({}),
      codexEntries: blockedSection('codex_entries', '[]', 'invalid'),
    })).toBe('codexEntries')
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

  it('seeds V2 Story Frame through the canonical snake_case adapter', () => {
    const content = {
      schemaVersion: 2 as const,
      story_frame: 'live story',
      volume_map: 'volume',
      codex_entries: [],
      pending_hooks: 'hooks',
    }
    const next = seedEditableFromAcceptFormatReport(
      content,
      {
        ...v2Report(content),
        status: 'needs_input',
        storyFrame: blockedSection('story_frame', 'proposed story', 'needs_input'),
      },
      'storyFrame',
    )
    expect(next).toMatchObject({ schemaVersion: 2, story_frame: 'proposed story' })
    expect('storyFrame' in next).toBe(false)
  })

  it('does not coerce invalid V2 Codex JSON from a format report', () => {
    const content = {
      schemaVersion: 2 as const,
      story_frame: 'story',
      volume_map: 'volume',
      codex_entries: [],
      pending_hooks: 'hooks',
    }
    const next = seedEditableFromAcceptFormatReport(
      content,
      {
        ...v2Report(content),
        status: 'invalid',
        codexEntries: blockedSection('codex_entries', '[{"kind":"hook"}]', 'invalid'),
      },
      'codexEntries',
    )
    expect(next).toBe(content)
  })
})

function blockedSection(
  section: 'story_frame',
  source: string,
  status: 'needs_input' | 'invalid',
): NonNullable<BookBibleFormatReport['storyFrame']>
function blockedSection(
  section: 'codex_entries',
  source: string,
  status: 'needs_input' | 'invalid',
): NonNullable<BookBibleFormatReport['codexEntries']>
function blockedSection(
  section: 'story_frame' | 'codex_entries',
  source: string,
  status: 'needs_input' | 'invalid',
) {
  const hash = stableContentHash(source)
  return {
    section,
    status,
    originalSource: source,
    diagnostics: [],
    sourceMap: { contentHash: hash, entries: [] },
    operations: [],
    beforeHash: hash,
    afterHash: hash,
  } as unknown as NonNullable<
    BookBibleFormatReport['storyFrame'] | BookBibleFormatReport['codexEntries']
  >
}

function validSection(
  section: 'pending_hooks' | 'volume_map' | 'story_frame' | 'codex_entries',
  source: string,
) {
  const hash = stableContentHash(source)
  return {
    section,
    status: 'valid',
    document: section === 'codex_entries' || section === 'pending_hooks' ? [] : {},
    canonical: source,
    diagnostics: [],
    sourceMap: { contentHash: hash, entries: [] },
    operations: [],
    beforeHash: hash,
    afterHash: hash,
  }
}

function v2Report(content: {
  readonly story_frame: string
  readonly volume_map: string
  readonly codex_entries: readonly unknown[]
  readonly pending_hooks: string
}): BookBibleFormatReport {
  return {
    status: 'valid',
    storyFrame: validSection('story_frame', content.story_frame),
    volumeMap: validSection('volume_map', content.volume_map),
    codexEntries: validSection(
      'codex_entries',
      JSON.stringify(content.codex_entries, null, 2),
    ),
    pendingHooks: validSection('pending_hooks', content.pending_hooks),
  } as unknown as BookBibleFormatReport
}

describe('V2 format report alignment', () => {
  it('matches all four canonical sections and notices a single-section drift', () => {
    const content = {
      schemaVersion: 2 as const,
      story_frame: 'story',
      volume_map: 'volume',
      codex_entries: [],
      pending_hooks: 'hooks',
    }
    const aligned = v2Report(content)
    expect(formatReportMatchesContent(aligned, content)).toBe(true)
    const drifted = { ...content, story_frame: 'changed story' }
    expect(formatReportMatchesContent(aligned, drifted)).toBe(false)
    expect(formatReportTouchesContent(aligned, drifted)).toBe(true)
  })
})
