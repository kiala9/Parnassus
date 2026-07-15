import { describe, expect, it } from 'vitest'
import { serializeHookDocument } from '@muses/writing-formats'
import type { BookBibleDraftContent } from '../../shared/ipc-contract.js'
import {
  BookBibleFormatGateError,
  gateArchitectBookBible,
  gateWorkshopBookBible,
  requireWorkshopBookBible,
} from './bookbible-format-gate.js'

function hooks(count = 3): string {
  return serializeHookDocument(Array.from({ length: count }, (_, index) => ({
    id: `H${String(index + 1).padStart(3, '0')}`,
    description: `伏笔 ${index + 1}`,
    type: 'mystery',
    status: 'planted' as const,
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: `回收 ${index + 1}`,
    payoffTiming: 'mid-arc' as const,
    coreHook: index === 0,
    notes: '',
  })))
}

function volumeMap(volumeCount = 5, keyResultCount = 3, pacingCount = 6): string {
  const volumes = Array.from({ length: volumeCount }, (_, volumeIndex) => {
    const ordinal = volumeIndex + 1
    const id = `V${String(ordinal).padStart(3, '0')}`
    return [
      '---VOLUME---',
      `id: ${id}`,
      `title: 第${ordinal}卷`,
      '---THEME---',
      `主题 ${ordinal}`,
      '---EMOTIONAL_ARC---',
      `压抑 ${ordinal} → 反抗 ${ordinal}`,
      '---OBJECTIVE---',
      `完成目标 ${ordinal}`,
      '---KEY_RESULTS---',
      ...Array.from({ length: keyResultCount }, (_, index) => `${index + 1}. 结果 ${ordinal}-${index + 1}`),
      '---BRIDGE_PROMISE---',
      `进入下一卷 ${ordinal}`,
      '---IRREVERSIBLE_EVENT---',
      `事件 ${ordinal} 不可逆`,
      '---END_VOLUME---',
      '',
    ].join('\n')
  })
  return [
    ...volumes,
    '---PACING_PRINCIPLES---',
    ...Array.from({ length: pacingCount }, (_, index) => `${index + 1}. 节奏 ${index + 1}`),
    '---END_VOLUME_MAP---',
  ].join('\n')
}

function content(overrides: Partial<BookBibleDraftContent> = {}): BookBibleDraftContent {
  return {
    storyFrame: '故事框架',
    volumeMap: volumeMap(),
    roles: '---ROLE---\ntier: major\nname: 主角\n---CONTENT---\n人物正文',
    bookRules: 'genre: 仙侠',
    pendingHooks: hooks(),
    ...overrides,
  }
}

describe('gateArchitectBookBible', () => {
  it('accepts canonical complete output and enforces generation counts', () => {
    const result = gateArchitectBookBible(content())

    expect(result.status).toBe('valid')
    expect(result.content.volumeMap).toBe(volumeMap())
    expect(result.content.pendingHooks).toBe(hooks())
    expect(result.formatReport.status).toBe('valid')
  })

  it('materializes deterministic repairs before review and preserves originals in the report', () => {
    const rawHooks = hooks().replace('planted', 'PLANTED').replace('true', 'YES')
    const rawVolumeMap = volumeMap().replace('---VOLUME---', '---volume---')
    const result = gateArchitectBookBible(content({
      pendingHooks: rawHooks,
      volumeMap: rawVolumeMap,
    }))

    expect(result.status).toBe('repaired')
    expect(result.content.pendingHooks).toBe(hooks())
    expect(result.content.volumeMap).toBe(volumeMap())
    expect(result.formatReport.pendingHooks).toEqual(expect.objectContaining({ originalSource: rawHooks }))
    expect(result.formatReport.volumeMap).toEqual(expect.objectContaining({ originalSource: rawVolumeMap }))
  })

  it('returns needs_input without canonicalizing when generation counts are incomplete', () => {
    const original = content({
      pendingHooks: hooks(2),
      volumeMap: volumeMap(4, 2, 5),
    })
    const result = gateArchitectBookBible(original)

    expect(result.status).toBe('needs_input')
    expect(result.content).toEqual(original)
    expect(result.formatReport.pendingHooks.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'generation.hook_count' })]),
    )
    expect(result.formatReport.pendingHooks).toEqual(expect.objectContaining({
      partialDocument: expect.any(Array),
      originalSource: original.pendingHooks,
    }))
    expect(result.formatReport.volumeMap.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'generation.volume_count' }),
        expect.objectContaining({ code: 'generation.key_result_count' }),
        expect.objectContaining({ code: 'generation.pacing_count' }),
      ]),
    )
  })

  it('returns invalid and retains the raw section on duplicate IDs', () => {
    const duplicateHooks = hooks().replace('H002', 'H001')
    const original = content({ pendingHooks: duplicateHooks })
    const result = gateArchitectBookBible(original)

    expect(result.status).toBe('invalid')
    expect(result.content).toEqual(original)
    expect(result.formatReport.pendingHooks).toEqual(expect.objectContaining({ originalSource: duplicateHooks }))
  })
})

describe('gateWorkshopBookBible', () => {
  it('does not enforce Architect generation counts', () => {
    const result = gateWorkshopBookBible(content({
      pendingHooks: hooks(1),
      volumeMap: volumeMap(1, 1, 1),
    }))

    expect(result.status).toBe('valid')
    expect(result.content.pendingHooks).toBe(hooks(1))
    expect(result.content.volumeMap).toBe(volumeMap(1, 1, 1))
  })

  it('repairs representation-only noise and fail-closes on invalid structure', () => {
    const rawHooks = hooks(1).replace('planted', 'PLANTED')
    const repaired = gateWorkshopBookBible(content({
      pendingHooks: rawHooks,
      volumeMap: volumeMap(1, 1, 1),
    }))
    expect(repaired.status).toBe('repaired')
    expect(repaired.content.pendingHooks).toBe(hooks(1))

    const broken = gateWorkshopBookBible(content({
      pendingHooks: hooks(1).replace('| H001 |', '| HX |'),
      volumeMap: volumeMap(1, 1, 1),
    }))
    expect(broken.status).toBe('needs_input')
    expect(broken.content.pendingHooks).toContain('| HX |')

    expect(() => requireWorkshopBookBible(content({ pendingHooks: 'not a table', volumeMap: 'nope' })))
      .toThrow(BookBibleFormatGateError)
  })
})
