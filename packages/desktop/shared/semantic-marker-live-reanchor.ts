import {
  parseHookDocument,
  parseVolumeMapDocument,
  resolveBookBibleSemanticTarget,
  stableContentHash,
} from '@muses/writing-formats'
import type {
  AuditAnchor,
  BookBibleFormatSourceMap,
  BookBibleSemanticTarget,
} from '@muses/writing-contracts'
import type { MarkerIssue } from './ipc-contract'

export const LIVE_REANCHOR_UNAVAILABLE = '位置不可用'
export const LIVE_REANCHOR_CONTENT_CHANGED =
  '内容已变更，请保存并重审后重新定位'

export type LiveReanchorReason =
  | typeof LIVE_REANCHOR_UNAVAILABLE
  | typeof LIVE_REANCHOR_CONTENT_CHANGED

export type LiveReanchorResult =
  | {
      readonly status: 'aligned' | 'reanchored'
      readonly issue: MarkerIssue
      readonly target: BookBibleSemanticTarget
    }
  | {
      readonly status: 'unavailable'
      readonly reason: LiveReanchorReason
      readonly issue: MarkerIssue
    }

function lineOfOffset(text: string, idx: number): number {
  let line = 1
  for (let i = 0; i < idx && i < text.length; i++) {
    if (text[i] === '\n') line++
  }
  return line
}

function isModernSemanticIssue(issue: MarkerIssue): boolean {
  return (
    (issue.section === 'pendingHooks' || issue.section === 'volumeMap')
    && issue.semanticTargetAvailable === true
    && issue.semanticTarget != null
    && typeof issue.semanticSourceHash === 'string'
    && issue.semanticSourceHash.length > 0
  )
}

/** Owner-compatible: field identity immutable; list targets allow index shift only. */
export function isSemanticOwnerCompatible(
  previous: BookBibleSemanticTarget,
  candidate: BookBibleSemanticTarget,
): boolean {
  if (previous.section === 'pending_hooks') {
    return (
      candidate.section === 'pending_hooks'
      && candidate.recordId === previous.recordId
      && candidate.field === previous.field
    )
  }
  if (previous.section !== 'volume_map' || candidate.section !== 'volume_map') {
    return false
  }

  if ('list' in previous && previous.list === 'pacingPrinciples') {
    return 'list' in candidate && candidate.list === 'pacingPrinciples'
  }

  if ('list' in previous && previous.list === 'keyResults') {
    return (
      'list' in candidate
      && candidate.list === 'keyResults'
      && 'volumeId' in candidate
      && candidate.volumeId === previous.volumeId
    )
  }

  if ('field' in previous && 'volumeId' in previous) {
    return (
      'field' in candidate
      && 'volumeId' in candidate
      && !('list' in candidate && candidate.list !== undefined)
      && candidate.volumeId === previous.volumeId
      && candidate.field === previous.field
    )
  }

  return false
}

export function semanticTargetsEqual(
  left: BookBibleSemanticTarget,
  right: BookBibleSemanticTarget,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function parseLiveSourceMap(
  section: 'pendingHooks' | 'volumeMap',
  sectionText: string,
): BookBibleFormatSourceMap | null {
  try {
    return section === 'pendingHooks'
      ? parseHookDocument(sectionText).sourceMap
      : parseVolumeMapDocument(sectionText).sourceMap
  } catch {
    return null
  }
}

function exactEvidenceHitsInEntry(
  sectionText: string,
  entry: BookBibleFormatSourceMap['entries'][number],
  evidence: string,
): Array<{ readonly from: number; readonly to: number }> {
  const slice = sectionText.slice(entry.range.from, entry.range.to)
  const hits: Array<{ from: number; to: number }> = []
  let from = 0
  while (from <= slice.length) {
    const idx = slice.indexOf(evidence, from)
    if (idx < 0) break
    hits.push({
      from: entry.range.from + idx,
      to: entry.range.from + idx + evidence.length,
    })
    from = idx + Math.max(1, evidence.length)
  }
  return hits
}

function targetStillPresent(
  section: 'pendingHooks' | 'volumeMap',
  sectionText: string,
  target: BookBibleSemanticTarget,
): boolean {
  const sourceMap = parseLiveSourceMap(section, sectionText)
  if (!sourceMap) return false
  return sourceMap.entries.some((entry) => semanticTargetsEqual(entry.target, target))
}

/**
 * Align a modern Hook/volume issue to live section text.
 * Hash match → keep when target still present.
 * Hash drift → owner-compatible exact evidence unique hit + sourceMap containment check.
 * Legacy / incomplete provenance never revives.
 */
export function reanchorSemanticMarkerIssue(
  issue: MarkerIssue,
  sectionText: string,
): LiveReanchorResult {
  if (issue.section !== 'pendingHooks' && issue.section !== 'volumeMap') {
    return { status: 'unavailable', reason: LIVE_REANCHOR_UNAVAILABLE, issue }
  }

  if (issue.semanticTargetAvailable === false) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_UNAVAILABLE, issue }
  }

  if (!isModernSemanticIssue(issue)) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_UNAVAILABLE, issue }
  }

  const previousTarget = issue.semanticTarget!
  const liveHash = stableContentHash(sectionText)

  if (issue.semanticSourceHash === liveHash) {
    if (!targetStillPresent(issue.section, sectionText, previousTarget)) {
      return { status: 'unavailable', reason: LIVE_REANCHOR_UNAVAILABLE, issue }
    }
    return { status: 'aligned', issue, target: previousTarget }
  }

  const evidence = issue.evidence.trim()
  if (evidence.length === 0) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_CONTENT_CHANGED, issue }
  }

  const sourceMap = parseLiveSourceMap(issue.section, sectionText)
  if (!sourceMap) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_CONTENT_CHANGED, issue }
  }

  type Hit = {
    readonly entry: BookBibleFormatSourceMap['entries'][number]
    readonly from: number
    readonly to: number
  }
  const hits: Hit[] = []
  for (const entry of sourceMap.entries) {
    if (!isSemanticOwnerCompatible(previousTarget, entry.target)) continue
    for (const span of exactEvidenceHitsInEntry(sectionText, entry, evidence)) {
      hits.push({ entry, from: span.from, to: span.to })
    }
  }

  // Exactly one owner-compatible *entry* may contain the evidence.
  const hitEntries: BookBibleFormatSourceMap['entries'][number][] = []
  for (const hit of hits) {
    if (!hitEntries.some((entry) => entry === hit.entry
      || (
        entry.range.from === hit.entry.range.from
        && entry.range.to === hit.entry.range.to
        && semanticTargetsEqual(entry.target, hit.entry.target)
      ))) {
      hitEntries.push(hit.entry)
    }
  }

  if (hitEntries.length !== 1) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_CONTENT_CHANGED, issue }
  }

  const chosenEntry = hitEntries[0]!
  const chosenHit = hits.find((hit) => hit.entry === chosenEntry
    || (
      hit.entry.range.from === chosenEntry.range.from
      && hit.entry.range.to === chosenEntry.range.to
      && semanticTargetsEqual(hit.entry.target, chosenEntry.target)
    ))!
  const anchor: AuditAnchor = {
    matchQuality: 'exact',
    line: lineOfOffset(sectionText, chosenHit.from),
    charStart: chosenHit.from,
    charEnd: chosenHit.to,
  }

  const resolved = resolveBookBibleSemanticTarget({
    section: issue.section,
    sectionText,
    anchor,
    knownMap: sourceMap,
  })
  if (!resolved.available || !resolved.target) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_CONTENT_CHANGED, issue }
  }
  if (!semanticTargetsEqual(resolved.target, chosenEntry.target)) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_CONTENT_CHANGED, issue }
  }
  if (!isSemanticOwnerCompatible(previousTarget, resolved.target)) {
    return { status: 'unavailable', reason: LIVE_REANCHOR_CONTENT_CHANGED, issue }
  }

  const nextIssue: MarkerIssue = {
    ...issue,
    anchor,
    semanticTarget: resolved.target,
    semanticTargetAvailable: true,
    semanticSourceHash: liveHash,
  }
  return { status: 'reanchored', issue: nextIssue, target: resolved.target }
}
