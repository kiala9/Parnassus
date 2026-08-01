import { describe, expect, it } from 'vitest'
import type { AskQuestionSegment, ChatMessage } from '../../shared/session'
import {
  appendFoundationEvidence,
  archiveFoundationDecision,
  archiveFoundationQuestion,
  emptyFoundationEvidenceArchive,
  ensureFoundationEvidenceArchive,
  isExternalFoundationCommentEvidence,
  queryFoundationEvidence,
  readFoundationEvidence,
  validateFoundationEvidenceRef,
} from './foundation-evidence'
import { createFoundationInterview } from './foundation-interview'

function question(revision: number, description: string): AskQuestionSegment {
  return {
    kind: 'askQuestion',
    toolCallId: `tool-${revision}`,
    questionId: 'q-premise',
    interviewId: 'foundation-test',
    anchorKey: 'premise_hook',
    question: '主角怎样注销神籍？',
    options: [
      {
        id: 'option-a',
        slotId: 'slot-1',
        label: '神籍司弃吏',
        description,
        consequence: '每次查案都会失去一段合法身份。',
      },
      {
        id: 'option-b',
        slotId: 'slot-2',
        label: '失格巡神官',
        description: '沿旧案追查被复活的同僚。',
        consequence: '越权执法会反复重演旧案。',
      },
      {
        id: 'option-c',
        slotId: 'slot-3',
        label: '祭典逃亡者',
        description: '从献祭现场逃出后追查神父。',
        consequence: '神父会持续借人间身份追捕他。',
      },
    ],
    allowFreeform: true,
    allowSkip: true,
    allowCancel: true,
    revision,
    state: 'waiting',
  }
}

describe('Foundation evidence archive', () => {
  it('keeps immutable card revisions with host identities and supersedes links', () => {
    let archive = archiveFoundationQuestion(
      emptyFoundationEvidenceArchive('complete'),
      question(1, '从神籍司旧档追查最早的注销案。'),
    )
    archive = archiveFoundationQuestion(
      archive,
      question(2, '从神籍司密库追查被删改的最早注销案。'),
    )

    const cards = archive.artifacts.filter((artifact) =>
      artifact.kind === 'card' && artifact.optionId === 'option-a')
    expect(cards).toHaveLength(2)
    expect(cards[0]?.artifactId).not.toBe(cards[1]?.artifactId)
    expect(cards[1]?.supersedes).toBe(cards[0]?.artifactId)
    expect(cards[0]?.content).toContain('旧档')
    expect(cards[1]?.content).toContain('密库')
  })

  it('validates only refs actually disclosed by query/read and rejects forged hashes', () => {
    let archive = emptyFoundationEvidenceArchive('complete')
    archive = appendFoundationEvidence(archive, {
      kind: 'source_message',
      revision: 1,
      authority: 'author',
      sourceMessageId: 'message-1',
      content: '之前聊天里的神父负责保管最早的神籍注销册。',
    }).archive

    const queried = queryFoundationEvidence(archive, { query: '神父' })
    expect(queried.hits).toHaveLength(1)
    const hit = queried.hits[0]!
    const disclosed = new Set([`${hit.ref.artifactId}:${hit.ref.excerptHash}`])
    expect(validateFoundationEvidenceRef(archive, hit.ref, disclosed)).toBe(true)
    expect(validateFoundationEvidenceRef(archive, {
      ...hit.ref,
      excerptHash: '0'.repeat(64),
    }, disclosed)).toBe(false)
    expect(validateFoundationEvidenceRef(archive, {
      ...hit.ref,
      revision: 99,
    }, disclosed)).toBe(false)
    expect(readFoundationEvidence(archive, [hit.artifactId])[0]?.excerpt)
      .toContain('神籍注销册')
  })

  it('archives the author decision and raw comment with graph links', () => {
    const segment = question(1, '调查旧档。')
    let archive = archiveFoundationQuestion(emptyFoundationEvidenceArchive('complete'), segment)
    archive = archiveFoundationDecision(archive, {
      segment,
      response: { kind: 'option', optionId: 'option-b', note: '1号作为队友，3号作为前中期竞敌。' },
      decisionId: 'anchor:premise_hook',
      reason: '1号作为队友，3号作为前中期竞敌。',
    })
    const decision = archive.artifacts.find((artifact) => artifact.kind === 'decision')!
    const comment = archive.artifacts.find((artifact) => artifact.kind === 'comment')!
    expect(decision.parentRefs.length).toBeGreaterThanOrEqual(2)
    expect(comment.parentRefs).toEqual([decision.artifactId])
    expect(comment.content).toBe('1号作为队友，3号作为前中期竞敌。')
    expect(isExternalFoundationCommentEvidence(comment, {
      commentId: 'anchor:premise_hook',
      commentHash: comment.contentHash,
    }, archive)).toBe(false)
    expect(isExternalFoundationCommentEvidence(decision, {
      commentId: 'anchor:premise_hook',
      commentHash: comment.contentHash,
    }, archive)).toBe(false)
    const unselectedCard = archive.artifacts.find((artifact) =>
      artifact.kind === 'card' && artifact.optionId === 'option-a')!
    expect(isExternalFoundationCommentEvidence(unselectedCard, {
      commentId: 'anchor:premise_hook',
      commentHash: comment.contentHash,
    }, archive)).toBe(true)
    const selectedCard = archive.artifacts.find((artifact) =>
      artifact.kind === 'card' && artifact.optionId === 'option-b')!
    expect(isExternalFoundationCommentEvidence(selectedCard, {
      commentId: 'anchor:premise_hook',
      commentHash: comment.contentHash,
    }, archive)).toBe(false)

    const historicalQuestion: AskQuestionSegment = {
      ...segment,
      toolCallId: 'call-old',
      questionId: 'question-old',
      revision: 0,
    }
    const withHistoricalQuestion = archiveFoundationQuestion(archive, historicalQuestion)
    const historicalSelectedCard = withHistoricalQuestion.artifacts.find((artifact) =>
      artifact.kind === 'card'
      && artifact.questionId === 'question-old'
      && artifact.optionId === 'option-b')!
    expect(isExternalFoundationCommentEvidence(historicalSelectedCard, {
      commentId: 'anchor:premise_hook',
      commentHash: comment.contentHash,
    }, withHistoricalQuestion)).toBe(true)
  })

  it('lazy-upgrades legacy interviews as legacy_partial and preserves session attachments', () => {
    const messages: ChatMessage[] = [{
      id: 'user-attachment',
      role: 'user',
      content: '参考附件',
      createdAt: '2026-08-02T00:00:00.000Z',
      metadata: {
        attachments: [{
          kind: 'editor',
          selection: '附件里的主教曾经是神籍司审计员。',
          context: '旧设定',
          bookId: 'scratch',
          chapter: 0,
        }],
      },
    }]
    const current = createFoundationInterview({
      messages,
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const {
      evidenceArchive: _evidenceArchive,
      briefHistory: _briefHistory,
      ...legacyBase
    } = current
    void _evidenceArchive
    void _briefHistory
    const legacy = {
      ...legacyBase,
      version: 1 as const,
    }
    const upgraded = ensureFoundationEvidenceArchive(legacy, messages)
    expect(upgraded.version).toBe(2)
    expect(upgraded.evidenceArchive?.completeness).toBe('legacy_partial')
    expect(upgraded.evidenceArchive?.artifacts[0]?.content).toContain('主教曾经是神籍司审计员')
  })

  it('reconstructs the current decision graph when lazy-upgrading an answered V1 segment', () => {
    const current = createFoundationInterview({
      messages: [],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const answeredSegment: AskQuestionSegment = {
      ...question(1, '调查旧档。'),
      interviewId: current.id,
      state: 'answered',
      response: {
        kind: 'option',
        optionId: 'option-b',
        note: '照前面调查味重的处理。',
      },
    }
    const messages: ChatMessage[] = [{
      id: 'assistant-question',
      role: 'assistant',
      content: '',
      createdAt: '2026-08-02T00:00:00.000Z',
      segments: [answeredSegment],
    }]
    const {
      evidenceArchive: _evidenceArchive,
      briefHistory: _briefHistory,
      ...legacyBase
    } = current
    void _evidenceArchive
    void _briefHistory
    const upgraded = ensureFoundationEvidenceArchive({
      ...legacyBase,
      version: 1 as const,
    }, messages)
    const archive = upgraded.evidenceArchive!
    const comment = archive.artifacts.find((artifact) => artifact.kind === 'comment')!
    const currentSelected = archive.artifacts.find((artifact) =>
      artifact.kind === 'card'
      && artifact.questionId === answeredSegment.questionId
      && artifact.optionId === 'option-b')!
    expect(comment.content).toBe('照前面调查味重的处理。')
    expect(isExternalFoundationCommentEvidence(currentSelected, {
      commentId: 'anchor:premise_hook',
      commentHash: comment.contentHash,
    }, archive)).toBe(false)
  })
})
