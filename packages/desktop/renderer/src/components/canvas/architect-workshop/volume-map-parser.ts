import type { MarkerIssue } from '../../../../../shared/ipc-contract'

/**
 * Pure, renderer-safe volume-map parser (adaptive-comments Task 6).
 *
 * Splits a volumeMap markdown string into per-volume semantic slices with
 * absolute source offsets (every slice satisfies
 * `raw.slice(from, to) === text`), and maps marker issues onto those slices.
 * Deterministic, no I/O, no component coupling.
 */

export interface SourceSlice {
  readonly text: string
  readonly from: number
  readonly to: number
}

export interface ParsedVolume {
  readonly id: string
  readonly ordinal: number
  readonly title: string
  readonly source: SourceSlice
  readonly themeTone: SourceSlice | null
  readonly objective: SourceSlice | null
  readonly keyResults: readonly SourceSlice[]
  readonly bridgePromise: SourceSlice | null
  readonly irreversibleEvent: SourceSlice | null
  readonly remainder: readonly SourceSlice[]
}

export interface ParsedVolumeMap {
  readonly volumes: readonly ParsedVolume[]
  readonly pacing: SourceSlice | null
  readonly leading: SourceSlice | null
  readonly parsed: boolean
}

export type VolumeSliceKind =
  | 'themeTone'
  | 'objective'
  | 'keyResult'
  | 'bridgePromise'
  | 'irreversibleEvent'
  | 'remainder'

export interface VolumeIssueLocation {
  readonly volumeId: string
  readonly volumeOrdinal: number
  readonly sliceKind: VolumeSliceKind | null
  readonly sliceIndex: number | null
  readonly from: number
  readonly to: number
}

// Copied from packages/writing-agents/src/foundation-reviewer.ts
// VOLUME_HEADER_RE near L295 and protected-label family near L558.
// Do not import that renderer-unsafe barrel: it reaches Node-only modules.
const CHINESE_VOLUME_NUMERAL = '[一二三四五六七八九十百千万零〇两\\d]+'
const VOLUME_HEADER_RE = new RegExp(
  `^#{1,6}\\s*(?:第\\s*${CHINESE_VOLUME_NUMERAL}\\s*卷|卷\\s*${CHINESE_VOLUME_NUMERAL}|Volume\\s+\\d+|Vol\\.?\\s*\\d+).*$`,
  'imu',
)
const PROTECTED_LABEL_RE =
  /(?:^|\s)(?:Objective|Key Results?|OKR|KRs?|目标|核心目标|关键结果|卷尾不可逆事件|不可逆事件|不可逆转折)[：:：\s]/iu

// Renderer-local anchored label families. A line is a semantic label only
// when it matches a Markdown heading form or a line-start inline-label form —
// a prose substring is never promoted (PROTECTED_LABEL_RE alone allows
// mid-line matches, so it is only used as a cheap pre-filter below).
type LabelKind = Exclude<VolumeSliceKind, 'remainder'>

const LABEL_FAMILIES: ReadonlyArray<{ readonly kind: LabelKind; readonly body: string }> = [
  { kind: 'keyResult', body: '(?:Key\\s+Results?|OKR|KRs?\\s*\\d*|关键结果\\s*\\d*)' },
  { kind: 'objective', body: '(?:Objective|核心目标|目标)' },
  { kind: 'bridgePromise', body: '(?:卷间承诺|Bridge\\s+Promise)' },
  { kind: 'irreversibleEvent', body: '(?:卷尾不可逆事件|不可逆事件|不可逆转折)' },
  { kind: 'themeTone', body: '(?:情绪曲线|主题|Theme\\s*/\\s*Tone|Theme|Tone)' },
]

const LABEL_MATCHERS: ReadonlyArray<{
  readonly kind: LabelKind
  readonly heading: RegExp
  readonly inline: RegExp
}> = LABEL_FAMILIES.map(({ kind, body }) => ({
  kind,
  heading: new RegExp(`^\\s{0,3}#{1,6}\\s*${body}(?=\\s|[：:]|$)`, 'iu'),
  inline: new RegExp(`^\\s*${body}\\s*[：:]`, 'iu'),
}))

// Pacing is a label family like the others (spec §13.2): a Markdown heading
// form or a line-start inline-label form — a prose substring is never promoted.
const PACING_HEADING_RE =
  /^\s{0,3}#{1,6}\s*(?:节奏原则|节奏规则|Pacing\s+Rules?|Pacing|节奏).*$/iu
const PACING_INLINE_RE =
  /^\s*(?:节奏原则|节奏规则|Pacing\s+Rules?|Pacing|节奏)\s*[：:]/iu

function isPacingLabelLine(text: string): boolean {
  return PACING_HEADING_RE.test(text) || PACING_INLINE_RE.test(text)
}

const HEADER_PARSE_RE = new RegExp(
  `^#{1,6}\\s*(第\\s*(${CHINESE_VOLUME_NUMERAL})\\s*卷|卷\\s*(${CHINESE_VOLUME_NUMERAL})|Volume\\s+(\\d+)|Vol\\.?\\s*(\\d+))\\s*(.*)$`,
  'iu',
)

interface RawLine {
  readonly text: string
  /** Absolute offset of the line start. */
  readonly from: number
  /** Absolute offset past the line, including its newline when present. */
  readonly to: number
}

function scanLines(raw: string): RawLine[] {
  const lines: RawLine[] = []
  let from = 0
  while (from < raw.length) {
    const nl = raw.indexOf('\n', from)
    if (nl === -1) {
      lines.push({ text: raw.slice(from), from, to: raw.length })
      break
    }
    lines.push({ text: raw.slice(from, nl), from, to: nl + 1 })
    from = nl + 1
  }
  return lines
}

const CHINESE_DIGITS: Readonly<Record<string, number>> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}
const CHINESE_UNITS: Readonly<Record<string, number>> = { 十: 10, 百: 100, 千: 1000 }

/** Total numeral converter for 零/〇/一..九/十/百/千/万/两 and Arabic digits. */
function parseNumeral(numeral: string): number {
  if (/^\d+$/.test(numeral)) return Number(numeral)
  let total = 0
  let section = 0
  let current = 0
  for (const char of numeral) {
    if (/\d/.test(char)) {
      current = current * 10 + Number(char)
    } else if (char in CHINESE_DIGITS) {
      current = CHINESE_DIGITS[char]!
    } else if (char in CHINESE_UNITS) {
      section += (current || 1) * CHINESE_UNITS[char]!
      current = 0
    } else if (char === '万') {
      total = (total + section + current) * 10000
      section = 0
      current = 0
    }
  }
  return total + section + current
}

/** Trim outer whitespace while keeping the substring identity invariant. */
function trimSlice(raw: string, from: number, to: number): SourceSlice | null {
  let start = from
  let end = to
  while (start < end && /\s/.test(raw[start]!)) start++
  while (end > start && /\s/.test(raw[end - 1]!)) end--
  if (start >= end) return null
  return { text: raw.slice(start, end), from: start, to: end }
}

function classifyLabelLine(text: string): LabelKind | null {
  if (!PROTECTED_LABEL_RE.test(text) && !/[：:]/.test(text) && !/^\s{0,3}#/.test(text)) {
    return null
  }
  for (const matcher of LABEL_MATCHERS) {
    if (matcher.heading.test(text) || matcher.inline.test(text)) return matcher.kind
  }
  return null
}

function parseHeader(line: RawLine): { ordinal: number; title: string } {
  const match = HEADER_PARSE_RE.exec(line.text)
  if (!match) return { ordinal: 0, title: line.text.replace(/^#{1,6}\s*/u, '').trim() }
  const numeral = match[2] ?? match[3] ?? match[4] ?? match[5] ?? '0'
  const marker = match[1]!.trim()
  const rest = (match[6] ?? '').replace(/^[·・:：\-–—\s]+/u, '').trim()
  return { ordinal: parseNumeral(numeral), title: rest.length > 0 ? rest : marker }
}

function parseVolume(raw: string, lines: RawLine[], rangeFrom: number, rangeTo: number): ParsedVolume {
  const bodyLines = lines.filter((line) => line.from >= rangeFrom && line.from < rangeTo)
  const headerLine = bodyLines[0]!
  const { ordinal, title } = parseHeader(headerLine)

  // Semantic blocks: a label line opens a block that extends to the next
  // label line or the volume end.
  const labelLines = bodyLines
    .slice(1)
    .map((line) => ({ line, kind: classifyLabelLine(line.text) }))
    .filter((entry): entry is { line: RawLine; kind: LabelKind } => entry.kind !== null)

  let themeTone: SourceSlice | null = null
  let objective: SourceSlice | null = null
  let bridgePromise: SourceSlice | null = null
  let irreversibleEvent: SourceSlice | null = null
  const keyResults: SourceSlice[] = []
  const remainder: SourceSlice[] = []
  const claimed: Array<{ from: number; to: number }> = []

  labelLines.forEach(({ line, kind }, index) => {
    const blockEnd = labelLines[index + 1]?.line.from ?? rangeTo
    const slice = trimSlice(raw, line.from, blockEnd)
    if (!slice) return
    claimed.push({ from: line.from, to: blockEnd })
    switch (kind) {
      case 'keyResult':
        keyResults.push(slice)
        break
      case 'objective':
        if (objective === null) objective = slice
        else remainder.push(slice)
        break
      case 'themeTone':
        if (themeTone === null) themeTone = slice
        else remainder.push(slice)
        break
      case 'bridgePromise':
        if (bridgePromise === null) bridgePromise = slice
        else remainder.push(slice)
        break
      case 'irreversibleEvent':
        if (irreversibleEvent === null) irreversibleEvent = slice
        else remainder.push(slice)
        break
    }
  })

  // Remainder: maximal complements of recognized semantic ranges after the
  // header — unmatched prose stays put, in order, blank separators included.
  let cursor = headerLine.to
  for (const range of claimed) {
    const gap = trimSlice(raw, cursor, range.from)
    if (gap) remainder.push(gap)
    cursor = range.to
  }
  const tail = trimSlice(raw, cursor, rangeTo)
  if (tail) remainder.push(tail)
  remainder.sort((a, b) => a.from - b.from)

  const source = trimSlice(raw, rangeFrom, rangeTo) ?? {
    text: raw.slice(rangeFrom, rangeTo),
    from: rangeFrom,
    to: rangeTo,
  }

  return {
    id: `volume-${ordinal}-${source.from}`,
    ordinal,
    title,
    source,
    themeTone,
    objective,
    keyResults,
    bridgePromise,
    irreversibleEvent,
    remainder,
  }
}

export function parseVolumeMap(raw: string): ParsedVolumeMap {
  const lines = scanLines(raw)

  // Volume-header line starts, via a global clone of VOLUME_HEADER_RE.
  const headerStarts: number[] = []
  const headerScan = new RegExp(VOLUME_HEADER_RE.source, 'gimu')
  for (let match = headerScan.exec(raw); match !== null; match = headerScan.exec(raw)) {
    headerStarts.push(match.index)
    if (headerScan.lastIndex === match.index) headerScan.lastIndex++
  }

  if (headerStarts.length === 0) {
    return {
      volumes: [],
      pacing: null,
      leading: raw.length ? { text: raw, from: 0, to: raw.length } : null,
      parsed: false,
    }
  }

  // Pacing: the first anchored pacing label (heading or line-start inline)
  // outside volume-header lines. Its block runs to the next volume header
  // (or raw end) and is excluded from adjacent volume/leading complements.
  const headerStartSet = new Set(headerStarts)
  const pacingLine = lines.find(
    (line) => !headerStartSet.has(line.from) && isPacingLabelLine(line.text),
  )
  let pacing: SourceSlice | null = null
  let pacingFrom = -1
  let pacingTo = -1
  if (pacingLine) {
    pacingFrom = pacingLine.from
    pacingTo = headerStarts.find((start) => start > pacingFrom) ?? raw.length
    pacing = trimSlice(raw, pacingFrom, pacingTo)
  }

  const boundaries = [...headerStarts, ...(pacingFrom >= 0 ? [pacingFrom] : [])]
    .sort((a, b) => a - b)

  const volumes = headerStarts.map((start) => {
    const next = boundaries.find((boundary) => boundary > start) ?? raw.length
    return parseVolume(raw, lines, start, next)
  })

  const leadingEnd = boundaries[0] ?? raw.length
  const leading = trimSlice(raw, 0, leadingEnd)

  return { volumes, pacing, leading, parsed: true }
}

interface SliceCandidate {
  readonly kind: VolumeSliceKind
  readonly index: number | null
  readonly slice: SourceSlice
}

function sliceCandidates(volume: ParsedVolume): SliceCandidate[] {
  const candidates: SliceCandidate[] = []
  if (volume.themeTone) candidates.push({ kind: 'themeTone', index: null, slice: volume.themeTone })
  if (volume.objective) candidates.push({ kind: 'objective', index: null, slice: volume.objective })
  if (volume.bridgePromise) {
    candidates.push({ kind: 'bridgePromise', index: null, slice: volume.bridgePromise })
  }
  if (volume.irreversibleEvent) {
    candidates.push({ kind: 'irreversibleEvent', index: null, slice: volume.irreversibleEvent })
  }
  volume.keyResults.forEach((slice, index) => {
    candidates.push({ kind: 'keyResult', index, slice })
  })
  volume.remainder.forEach((slice, index) => {
    candidates.push({ kind: 'remainder', index, slice })
  })
  return candidates.sort((a, b) => a.slice.from - b.slice.from)
}

function intersects(sliceFrom: number, sliceTo: number, from: number, to: number): boolean {
  return sliceFrom < to && sliceTo > from
}

function locateByRange(
  parsed: ParsedVolumeMap,
  from: number,
  to: number,
): VolumeIssueLocation | null {
  const volume = parsed.volumes.find((v) => intersects(v.source.from, v.source.to, from, to))
  if (!volume) return null
  const candidate = sliceCandidates(volume).find((entry) =>
    intersects(entry.slice.from, entry.slice.to, from, to),
  )
  if (!candidate) {
    return {
      volumeId: volume.id,
      volumeOrdinal: volume.ordinal,
      sliceKind: null,
      sliceIndex: null,
      from: volume.source.from,
      to: volume.source.to,
    }
  }
  return {
    volumeId: volume.id,
    volumeOrdinal: volume.ordinal,
    sliceKind: candidate.kind,
    sliceIndex: candidate.index,
    from: candidate.slice.from,
    to: candidate.slice.to,
  }
}

export function locateVolumeIssue(
  raw: string,
  parsed: ParsedVolumeMap,
  issue: MarkerIssue,
): VolumeIssueLocation | null {
  if (issue.anchor.matchQuality === 'none') return null

  const { charStart, charEnd } = issue.anchor
  const hasValidRange =
    typeof charStart === 'number' &&
    typeof charEnd === 'number' &&
    charStart >= 0 &&
    charEnd > charStart &&
    charEnd <= raw.length

  // A valid source range is authoritative: when it misses every volume the
  // issue stays unresolved — never remapped via evidence or a nearby line.
  if (hasValidRange) return locateByRange(parsed, charStart, charEnd)

  // Evidence fallback, only without source ranges: exactly one occurrence.
  const evidence = issue.evidence
  if (!evidence) return null
  const first = raw.indexOf(evidence)
  if (first < 0) return null
  if (raw.indexOf(evidence, first + 1) >= 0) return null
  return locateByRange(parsed, first, first + evidence.length)
}
