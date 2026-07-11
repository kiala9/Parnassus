// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import {
  locateVolumeIssue,
  parseVolumeMap,
  type ParsedVolume,
  type ParsedVolumeMap,
  type SourceSlice,
} from './volume-map-parser'

function makeIssue(overrides: Partial<MarkerIssue>): MarkerIssue {
  return {
    id: 'issue-1',
    dimension: '世界一致性',
    severity: 'warn',
    section: 'volumeMap',
    evidence: '',
    description: '测试用 issue',
    suggestion: '测试用建议',
    anchor: { matchQuality: 'exact' },
    ...overrides,
  }
}

/** Unique-substring range helper — fails loudly if the needle is not unique. */
function rangeOf(raw: string, needle: string): { charStart: number; charEnd: number } {
  const first = raw.indexOf(needle)
  if (first < 0) throw new Error(`needle not found: ${needle}`)
  if (raw.indexOf(needle, first + 1) >= 0) throw new Error(`needle not unique: ${needle}`)
  return { charStart: first, charEnd: first + needle.length }
}

function allSlices(parsed: ParsedVolumeMap): SourceSlice[] {
  const out: SourceSlice[] = []
  if (parsed.leading) out.push(parsed.leading)
  if (parsed.pacing) out.push(parsed.pacing)
  for (const volume of parsed.volumes) {
    out.push(volume.source)
    if (volume.themeTone) out.push(volume.themeTone)
    if (volume.objective) out.push(volume.objective)
    if (volume.bridgePromise) out.push(volume.bridgePromise)
    if (volume.irreversibleEvent) out.push(volume.irreversibleEvent)
    out.push(...volume.keyResults, ...volume.remainder)
  }
  return out
}

function volumeByOrdinal(parsed: ParsedVolumeMap, ordinal: number): ParsedVolume {
  const volume = parsed.volumes.find((v) => v.ordinal === ordinal)
  if (!volume) throw new Error(`missing volume ordinal ${ordinal}`)
  return volume
}

// ── Fixtures ────────────────────────────────────────────────────────────

/** 1 volume · inline labels · multi-line semantic block · negative prose. */
const ONE_VOLUME = [
  '前言：这段是未匹配的开头文字。',
  '',
  '## 第一卷 潮起',
  '开场未标签文字，属于本卷 remainder。',
  '本卷讨论主题但不是字段：这句必须留在 remainder。',
  '',
  '目标：确立潮汐剑律的基本世界观。',
  '补充说明：目标块允许跨行延伸。',
  'Key Results:',
  'KR1：主角获得剑名。',
  'KR2：测潮碑失声事件落地。',
  '卷间承诺：下一卷开启远海航线。',
  '不可逆事件：主角之名被海眼记录。',
  '主题：名与忘。',
].join('\n')

/** 3 volumes · heading labels · 十/二十 ordinals · pacing after the sequence. */
const THREE_VOLUMES = [
  '序言：三卷结构的未匹配开头。',
  '',
  '## 第十卷 归潮',
  '### Objective',
  '夺回姓名。',
  '### Key Results',
  '达成度可验证。',
  '### 关键结果 2',
  '第二个可验证结果。',
  '### Bridge Promise',
  '下一卷进入海眼。',
  '### 卷尾不可逆事件',
  '测潮碑碎裂。',
  '### Theme/Tone',
  '潮汐与记忆。',
  '',
  '## 第十一卷 空港',
  '情绪曲线：从压抑到释然。',
  '核心目标：建立空港贸易线。',
  '',
  '## 第二十卷 终章',
  '主题：告别。',
  '卷间承诺：无。',
  '',
  '## 节奏原则',
  '前三章一个小高潮。',
].join('\n')

/** 5 volumes · locate fixture: unique + duplicated evidence anchors. */
const FIVE_VOLUMES = [
  '## 第一卷',
  '重复证据句。',
  '目标：唯一目标一。',
  '',
  '## 第二卷',
  '重复证据句。',
  '目标：唯一目标二。',
  '',
  '## 第三卷',
  '目标：唯一目标三。',
  '',
  '## 第四卷',
  '目标：独一无二的证据锚点。',
  '',
  '## 第五卷',
  '目标：唯一目标五。',
].join('\n')

/** 8 volumes · every header form · Arabic digits · duplicate ordinal. */
const EIGHT_VOLUMES = [
  '## 第一卷',
  '甲一。',
  '',
  '## 卷 2',
  '乙二。',
  '',
  '## Volume 3',
  '丙三。',
  '',
  '## Vol. 4',
  '丁四。',
  '',
  '## 第五卷',
  '戊五。',
  '',
  '## 卷 2',
  '重复序数卷。',
  '',
  '## 第十一卷',
  '十一卷内容。',
  '',
  '## Vol 8',
  '第八卷内容。',
].join('\n')

const FIXTURES: ReadonlyArray<[name: string, raw: string, volumeCount: number]> = [
  ['one', ONE_VOLUME, 1],
  ['three', THREE_VOLUMES, 3],
  ['five', FIVE_VOLUMES, 5],
  ['eight', EIGHT_VOLUMES, 8],
]

// ── parseVolumeMap ──────────────────────────────────────────────────────

describe('parseVolumeMap · volume detection matrix', () => {
  it.each(FIXTURES)('%s: detects the expected volume count and parsed:true', (_name, raw, count) => {
    const parsed = parseVolumeMap(raw)
    expect(parsed.parsed).toBe(true)
    expect(parsed.volumes).toHaveLength(count)
  })

  it.each(FIXTURES)('%s: every slice satisfies raw.slice(from, to) === text', (_name, raw) => {
    const parsed = parseVolumeMap(raw)
    const slices = allSlices(parsed)
    expect(slices.length).toBeGreaterThan(0)
    for (const slice of slices) {
      expect(raw.slice(slice.from, slice.to)).toBe(slice.text)
    }
  })

  it('eight: converts 第一卷/卷 2/Volume 3/Vol. 4/第五卷/第十一卷/Vol 8 headers in order', () => {
    const parsed = parseVolumeMap(EIGHT_VOLUMES)
    expect(parsed.volumes.map((v) => v.ordinal)).toEqual([1, 2, 3, 4, 5, 2, 11, 8])
  })

  it('eight: duplicate ordinal labels get distinct ids', () => {
    const parsed = parseVolumeMap(EIGHT_VOLUMES)
    const ids = parsed.volumes.map((v) => v.id)
    expect(new Set(ids).size).toBe(8)
    for (const volume of parsed.volumes) {
      expect(volume.id).toBe(`volume-${volume.ordinal}-${volume.source.from}`)
    }
  })

  it('three: converts 十/十一/二十 ordinals', () => {
    const parsed = parseVolumeMap(THREE_VOLUMES)
    expect(parsed.volumes.map((v) => v.ordinal)).toEqual([10, 11, 20])
  })

  it('one: extracts the header title after the volume marker', () => {
    const parsed = parseVolumeMap(ONE_VOLUME)
    expect(parsed.volumes[0]!.title).toBe('潮起')
  })

  it('eight: title falls back to the volume marker when the header has no suffix', () => {
    const parsed = parseVolumeMap(EIGHT_VOLUMES)
    expect(parsed.volumes[0]!.title).toBe('第一卷')
    expect(parsed.volumes[3]!.title).toBe('Vol. 4')
  })
})

describe('parseVolumeMap · semantic slices', () => {
  it('one: inline 目标 label opens a multi-line objective block', () => {
    const volume = parseVolumeMap(ONE_VOLUME).volumes[0]!
    expect(volume.objective?.text).toBe(
      '目标：确立潮汐剑律的基本世界观。\n补充说明：目标块允许跨行延伸。',
    )
  })

  it('one: Key Results / KR1 / KR2 come back as key-result slices in source order', () => {
    const volume = parseVolumeMap(ONE_VOLUME).volumes[0]!
    expect(volume.keyResults.map((slice) => slice.text)).toEqual([
      'Key Results:',
      'KR1：主角获得剑名。',
      'KR2：测潮碑失声事件落地。',
    ])
  })

  it('one: 卷间承诺 / 不可逆事件 / 主题 inline labels are recognized', () => {
    const volume = parseVolumeMap(ONE_VOLUME).volumes[0]!
    expect(volume.bridgePromise?.text).toBe('卷间承诺：下一卷开启远海航线。')
    expect(volume.irreversibleEvent?.text).toBe('不可逆事件：主角之名被海眼记录。')
    expect(volume.themeTone?.text).toBe('主题：名与忘。')
  })

  it('three: heading-form Objective / Key Results / 关键结果 2 are recognized', () => {
    const volume = volumeByOrdinal(parseVolumeMap(THREE_VOLUMES), 10)
    expect(volume.objective?.text).toBe('### Objective\n夺回姓名。')
    expect(volume.keyResults.map((slice) => slice.text)).toEqual([
      '### Key Results\n达成度可验证。',
      '### 关键结果 2\n第二个可验证结果。',
    ])
  })

  it('three: Bridge Promise / 卷尾不可逆事件 / Theme/Tone headings are recognized', () => {
    const volume = volumeByOrdinal(parseVolumeMap(THREE_VOLUMES), 10)
    expect(volume.bridgePromise?.text).toBe('### Bridge Promise\n下一卷进入海眼。')
    expect(volume.irreversibleEvent?.text).toBe('### 卷尾不可逆事件\n测潮碑碎裂。')
    expect(volume.themeTone?.text).toBe('### Theme/Tone\n潮汐与记忆。')
  })

  it('three: 情绪曲线 and 核心目标 inline labels are recognized', () => {
    const volume = volumeByOrdinal(parseVolumeMap(THREE_VOLUMES), 11)
    expect(volume.themeTone?.text).toBe('情绪曲线：从压抑到释然。')
    expect(volume.objective?.text).toBe('核心目标：建立空港贸易线。')
  })

  it('one: a prose mention of 主题 mid-line is never promoted to a label', () => {
    const volume = parseVolumeMap(ONE_VOLUME).volumes[0]!
    const remainderText = volume.remainder.map((slice) => slice.text).join('\n')
    expect(remainderText).toContain('本卷讨论主题但不是字段：这句必须留在 remainder。')
    expect(volume.themeTone?.text).not.toContain('不是字段')
  })

  it('one: unmatched per-volume prose lands in remainder, in order', () => {
    const volume = parseVolumeMap(ONE_VOLUME).volumes[0]!
    expect(volume.remainder).toHaveLength(1)
    expect(volume.remainder[0]!.text).toBe(
      '开场未标签文字，属于本卷 remainder。\n本卷讨论主题但不是字段：这句必须留在 remainder。',
    )
  })

  it('one/three: unmatched preamble is returned as leading', () => {
    expect(parseVolumeMap(ONE_VOLUME).leading?.text).toBe('前言：这段是未匹配的开头文字。')
    expect(parseVolumeMap(THREE_VOLUMES).leading?.text).toBe('序言：三卷结构的未匹配开头。')
  })

  it('five: a fixture without preamble has leading null', () => {
    expect(parseVolumeMap(FIVE_VOLUMES).leading).toBeNull()
  })
})

describe('parseVolumeMap · pacing', () => {
  it('three: 节奏原则 after the sequence is returned as pacing, not the last volume', () => {
    const parsed = parseVolumeMap(THREE_VOLUMES)
    expect(parsed.pacing?.text).toBe('## 节奏原则\n前三章一个小高潮。')
    const last = volumeByOrdinal(parsed, 20)
    expect(last.source.to).toBeLessThanOrEqual(parsed.pacing!.from)
    expect(last.source.text).not.toContain('节奏')
  })

  it('Pacing Rules (English heading) is also extracted as pacing', () => {
    const raw = '## Volume 1\n目标：走出港口。\n\n## Pacing Rules\nSlow burn first act.'
    const parsed = parseVolumeMap(raw)
    expect(parsed.pacing?.text).toBe('## Pacing Rules\nSlow burn first act.')
    expect(parsed.volumes).toHaveLength(1)
    expect(parsed.volumes[0]!.source.text).not.toContain('Pacing')
  })

  it('fixtures without a pacing heading return pacing null', () => {
    expect(parseVolumeMap(ONE_VOLUME).pacing).toBeNull()
    expect(parseVolumeMap(FIVE_VOLUMES).pacing).toBeNull()
  })

  it('line-start inline 节奏原则 label is extracted as pacing, not the last volume', () => {
    const raw = '## 第一卷\n目标：走出港口。\n\n节奏原则：每卷至少一个小高潮。\n补充节奏说明行。'
    const parsed = parseVolumeMap(raw)
    expect(parsed.pacing?.text).toBe('节奏原则：每卷至少一个小高潮。\n补充节奏说明行。')
    expect(parsed.volumes).toHaveLength(1)
    expect(parsed.volumes[0]!.source.text).not.toContain('节奏原则')
  })

  it('line-start inline Pacing label (English) is extracted as pacing', () => {
    const raw = '## Volume 1\n目标：走出港口。\n\nPacing: slow burn first act.'
    const parsed = parseVolumeMap(raw)
    expect(parsed.pacing?.text).toBe('Pacing: slow burn first act.')
    expect(parsed.volumes[0]!.source.text).not.toContain('Pacing')
  })

  it('a mid-line prose mention of 节奏原则 is never promoted to pacing', () => {
    const raw = '## 第一卷\n正文提及节奏原则但不是字段：应留在卷内。\n目标：走出港口。'
    const parsed = parseVolumeMap(raw)
    expect(parsed.pacing).toBeNull()
    const volume = parsed.volumes[0]!
    const remainderText = volume.remainder.map((slice) => slice.text).join('\n')
    expect(remainderText).toContain('正文提及节奏原则但不是字段：应留在卷内。')
  })
})

describe('parseVolumeMap · malformed input', () => {
  it('input with no volume header returns parsed:false and one leading slice equal to raw', () => {
    const raw = '没有卷头的自由文本。\n第二行也没有。'
    const parsed = parseVolumeMap(raw)
    expect(parsed.parsed).toBe(false)
    expect(parsed.volumes).toHaveLength(0)
    expect(parsed.pacing).toBeNull()
    expect(parsed.leading).toEqual({ text: raw, from: 0, to: raw.length })
  })

  it('empty input returns parsed:false with leading null', () => {
    const parsed = parseVolumeMap('')
    expect(parsed.parsed).toBe(false)
    expect(parsed.volumes).toHaveLength(0)
    expect(parsed.leading).toBeNull()
  })
})

// ── locateVolumeIssue ───────────────────────────────────────────────────

describe('locateVolumeIssue', () => {
  const fiveParsed = parseVolumeMap(FIVE_VOLUMES)
  const threeParsed = parseVolumeMap(THREE_VOLUMES)

  it('resolves charStart/charEnd to the correct volume and semantic slice', () => {
    const range = rangeOf(FIVE_VOLUMES, '唯一目标三')
    const location = locateVolumeIssue(
      FIVE_VOLUMES,
      fiveParsed,
      makeIssue({ anchor: { ...range, matchQuality: 'exact' } }),
    )
    const volume = volumeByOrdinal(fiveParsed, 3)
    expect(location).toEqual({
      volumeId: volume.id,
      volumeOrdinal: 3,
      sliceKind: 'objective',
      sliceIndex: null,
      from: volume.objective!.from,
      to: volume.objective!.to,
    })
  })

  it('resolves a range inside unmatched prose to the remainder slice with its index', () => {
    const first = FIVE_VOLUMES.indexOf('重复证据句。')
    const location = locateVolumeIssue(
      FIVE_VOLUMES,
      fiveParsed,
      makeIssue({ anchor: { charStart: first, charEnd: first + 5, matchQuality: 'exact' } }),
    )
    expect(location?.volumeOrdinal).toBe(1)
    expect(location?.sliceKind).toBe('remainder')
    expect(location?.sliceIndex).toBe(0)
  })

  it('falls back to the volume itself (sliceKind null) when only the header intersects', () => {
    const range = rangeOf(FIVE_VOLUMES, '## 第三卷')
    const location = locateVolumeIssue(
      FIVE_VOLUMES,
      fiveParsed,
      makeIssue({ anchor: { ...range, matchQuality: 'exact' } }),
    )
    const volume = volumeByOrdinal(fiveParsed, 3)
    expect(location).toEqual({
      volumeId: volume.id,
      volumeOrdinal: 3,
      sliceKind: null,
      sliceIndex: null,
      from: volume.source.from,
      to: volume.source.to,
    })
  })

  it('resolves unique evidence only when source ranges are absent', () => {
    const location = locateVolumeIssue(
      FIVE_VOLUMES,
      fiveParsed,
      makeIssue({ evidence: '独一无二的证据锚点', anchor: { matchQuality: 'fuzzy' } }),
    )
    expect(location?.volumeOrdinal).toBe(4)
    expect(location?.sliceKind).toBe('objective')
  })

  it('does not fall back to evidence when a valid range misses every volume', () => {
    const range = rangeOf(THREE_VOLUMES, '序言')
    const location = locateVolumeIssue(
      THREE_VOLUMES,
      threeParsed,
      makeIssue({
        evidence: '潮汐与记忆',
        anchor: { ...range, matchQuality: 'exact' },
      }),
    )
    expect(location).toBeNull()
  })

  it('returns null for duplicated evidence', () => {
    const location = locateVolumeIssue(
      FIVE_VOLUMES,
      fiveParsed,
      makeIssue({ evidence: '重复证据句。', anchor: { matchQuality: 'fuzzy' } }),
    )
    expect(location).toBeNull()
  })

  it('returns null for evidence that never occurs, and for empty evidence', () => {
    expect(
      locateVolumeIssue(
        FIVE_VOLUMES,
        fiveParsed,
        makeIssue({ evidence: '不存在的证据', anchor: { matchQuality: 'fuzzy' } }),
      ),
    ).toBeNull()
    expect(
      locateVolumeIssue(
        FIVE_VOLUMES,
        fiveParsed,
        makeIssue({ evidence: '', anchor: { matchQuality: 'fuzzy' } }),
      ),
    ).toBeNull()
  })

  it("returns null for matchQuality:'none' even with valid offsets and unique evidence", () => {
    const range = rangeOf(FIVE_VOLUMES, '唯一目标三')
    const location = locateVolumeIssue(
      FIVE_VOLUMES,
      fiveParsed,
      makeIssue({
        evidence: '独一无二的证据锚点',
        anchor: { ...range, matchQuality: 'none' },
      }),
    )
    expect(location).toBeNull()
  })
})
