// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { BookBibleFormatReport } from '@muses/writing-formats'
import { describeAcceptFormatFailure } from './format-report-ui'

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
