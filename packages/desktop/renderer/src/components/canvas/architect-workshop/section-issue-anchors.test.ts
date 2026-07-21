import { describe, expect, it } from 'vitest'
import { parseArchitectCodexEntries, serializeArchitectCodexEntries, serializeVolumeMapDocument, stableContentHash } from '@muses/writing-formats'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { reanchorSectionIssues } from './section-issue-anchors'

function issue(
  id: string,
  evidence: string,
  source: string,
): MarkerIssue {
  const charStart = source.indexOf(evidence)
  return {
    id,
    section: 'storyFrame',
    dimension: '开篇节奏',
    severity: 'block',
    evidence,
    description: `${id} description`,
    suggestion: `${id} suggestion`,
    anchor: {
      matchQuality: 'exact',
      line: 1,
      charStart,
      charEnd: charStart + evidence.length,
    },
  }
}

describe('reanchorSectionIssues', () => {
  it('moves a nearby second comment after the first rewrite changes text length', () => {
    const original = '开场。第一处问题。第二处问题。收束。'
    const issues = [
      issue('first', '第一处问题', original),
      issue('second', '第二处问题', original),
    ]
    const rewritten = '开场。第一处问题已经改写成更长的事件链。第二处问题。收束。'

    const anchored = reanchorSectionIssues(issues, rewritten, 'storyFrame')

    expect(anchored[1]?.anchor).toEqual({
      matchQuality: 'exact',
      line: 1,
      charStart: rewritten.indexOf('第二处问题'),
      charEnd: rewritten.indexOf('第二处问题') + '第二处问题'.length,
    })
  })

  it('unplaces a nearby second comment when the first rewrite also replaces its evidence', () => {
    const original = '开场。第一处问题。第二处问题。收束。'
    const issues = [
      issue('first', '第一处问题', original),
      issue('second', '第二处问题', original),
    ]
    const rewritten = '开场。两处问题已合并成新的事件链。收束。'

    const anchored = reanchorSectionIssues(issues, rewritten, 'storyFrame')

    expect(anchored[1]?.anchor).toEqual({ matchQuality: 'none' })
  })

  it('preserves an explicitly unresolved anchor instead of guessing from matching evidence', () => {
    const source = '开场。仍然存在的证据。收束。'
    const unresolved = {
      ...issue('unresolved', '仍然存在的证据', source),
      anchor: { matchQuality: 'none' as const },
    }

    const [anchored] = reanchorSectionIssues([unresolved], source, 'storyFrame')

    expect(anchored?.anchor).toEqual({ matchQuality: 'none' })
  })

  it('does not range-reanchor Hook/volume issues (semanticTarget fail-closed)', () => {
    const source = '开场。第一处问题。收束。'
    const volumeIssue = {
      ...issue('vol', '第一处问题', source),
      section: 'volumeMap' as const,
    }

    const [anchored] = reanchorSectionIssues([volumeIssue], '开场。改写后仍含第一处问题。收束。', 'volumeMap')

    expect(anchored?.anchor).toEqual(volumeIssue.anchor)
  })

  it('projects reminted KR sibling after accept-like rewrite when marker source is trusted', () => {
    const original = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['甲关键结果', '乙关键结果'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    const rewritten = serializeVolumeMapDocument({
      volumes: [{
        id: 'V001',
        title: '第一卷',
        theme: '主题',
        emotionalArc: '弧',
        objective: '目标',
        keyResults: ['甲关键结果-改写', '乙关键结果'],
        bridgePromise: '桥',
        irreversibleEvent: '不可逆',
      }],
      pacingPrinciples: ['节奏一'],
    })
    const sibling: MarkerIssue = {
      id: 'kr-sibling',
      section: 'volumeMap',
      dimension: '卷纲',
      severity: 'warn',
      evidence: '乙的模糊非exact证据',
      description: 'sibling',
      suggestion: 'fix',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        list: 'keyResults',
        index: 1,
      },
      semanticSourceHash: stableContentHash(original),
    }

    const [projected] = reanchorSectionIssues(
      [sibling],
      rewritten,
      'volumeMap',
      original,
    )

    expect(projected?.semanticSourceHash).toBe(stableContentHash(rewritten))
    expect(projected?.semanticTarget).toEqual({
      section: 'volume_map',
      volumeId: 'V001',
      list: 'keyResults',
      index: 1,
    })
  })

  it('projects reminted Codex character field when live hash matches', () => {
    const raw = serializeArchitectCodexEntries([
      {
        id: 'codex:character:shen',
        name: '沈白',
        kind: 'character',
        data: {
          role: 'protagonist',
          knownInfo: ['已知'],
          unknownInfo: [],
          behavioralConstraints: [],
          motivation: { surface: '表层', hidden: '里层' },
          weaknesses: [],
          blindSpots: [],
          quirkAllowlist: [],
          signatureTics: [],
          voice: {
            forbiddenWords: [],
            catchphrases: [],
            sentenceLength: 'medium',
            formalityLevel: 3,
          },
          growthArc: {
            initialFlaw: 'flaw',
            currentStage: 'stage',
            milestoneChapters: [],
          },
        },
      },
    ])
    const nameRange = parseArchitectCodexEntries(raw).sourceMap.entries.find(
      (entry) => (
        entry.target.section === 'codex_entries'
        && entry.target.entryId === 'codex:character:shen'
        && entry.target.kind === 'character'
        && entry.target.field === 'name'
      ),
    )?.range
    if (!nameRange) {
      throw new Error('expected codex name source-map entry for fixture')
    }
    const codexIssue: MarkerIssue = {
      id: 'codex-1',
      section: 'codexEntries',
      dimension: '角色',
      severity: 'warn',
      evidence: '沈白',
      description: 'name',
      suggestion: 'fix',
      anchor: {
        matchQuality: 'exact',
        line: nameRange.line,
        charStart: nameRange.from,
        charEnd: nameRange.to,
      },
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'codex_entries',
        entryId: 'codex:character:shen',
        kind: 'character',
        field: 'name',
      },
      semanticSourceHash: stableContentHash(raw),
    }

    const [projected] = reanchorSectionIssues([codexIssue], raw, 'codexEntries')

    expect(projected?.semanticTargetAvailable).toBe(true)
    expect(projected?.semanticTarget).toEqual({
      section: 'codex_entries',
      entryId: 'codex:character:shen',
      kind: 'character',
      field: 'name',
    })
    expect(projected?.semanticSourceHash).toBe(stableContentHash(raw))
  })
})
