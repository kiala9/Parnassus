import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionStore } from './session-store'
import type { ChatMessage, ChatSegment, Session, SessionEvent, SessionScope } from '../../shared/session'
import { createFoundationBriefV2, createFoundationInterview } from './foundation-interview'
import { withFoundationBriefLifecycle } from './foundation-brief-lifecycle'

function installRecoveryFixture(
  path: string,
  foundationInterview: unknown,
  options: { legacy?: boolean } = {},
): string {
  const serialized = JSON.stringify(foundationInterview, null, 2)
  const recoveryId = createHash('sha256').update(serialized).digest('hex')
  const session = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  delete session['foundationInterview']
  if (!options.legacy) {
    session['foundationRecovery'] = {
      version: 1,
      reason: 'validation_failed',
      quarantinedAt: '2026-08-03T00:00:00.000Z',
      backupStatus: 'verified',
      recoveryId,
    }
  }
  session['foundationRecoveryError'] = options.legacy
    ? `Foundation state quarantined at ${join(path, '..', '.foundation-recovery')}`
    : 'Foundation state quarantined'
  writeFileSync(path, JSON.stringify(session, null, 2), 'utf8')
  const recoveryDir = join(path, '..', '.foundation-recovery')
  mkdirSync(recoveryDir, { recursive: true })
  writeFileSync(join(
    recoveryDir,
    `${session['id']}-${options.legacy ? recoveryId.slice(0, 20) : recoveryId}.json`,
  ), JSON.stringify({
    version: 1,
    ...(!options.legacy ? { recoveryId } : {}),
    quarantinedAt: '2026-08-03T00:00:00.000Z',
    sourceSessionPath: path,
    foundationInterview,
  }, null, 2), 'utf8')
  return recoveryId
}

describe('SessionStore', () => {
  let tmp: string
  let scratchDir: string
  let store: SessionStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-session-test-'))
    scratchDir = join(tmp, 'scratch-sessions')
    store = new SessionStore({ scratchRoot: scratchDir })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('creates a scratch session with auto-generated id', () => {
    const ref = store.createScratch({})
    expect(ref.scope).toBe('scratch')
    expect(ref.bookId).toBeNull()
    expect(ref.title).toBe('untitled')
    expect(ref.id).toMatch(/^session-/)
    expect(ref.messageCount).toBe(0)
    expect(existsSync(join(scratchDir, `${ref.id}.json`))).toBe(true)
  })

  it('creates a book session under the given book root', () => {
    const bookRoot = join(tmp, 'mybook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    const ref = store.createInBook({ bookRoot, bookId: 'book-123' })
    expect(ref.scope).toBe('book')
    expect(ref.bookId).toBe('book-123')
    expect(existsSync(join(bookRoot, '.swarm', 'sessions', `${ref.id}.json`))).toBe(true)
  })

  it('list-scratch returns all scratch session refs sorted by updatedAt desc', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'))
      const a = store.createScratch({ title: 'a' })
      vi.setSystemTime(new Date('2030-01-01T00:00:01.000Z'))
      const b = store.createScratch({ title: 'b' })
      const refs = store.listScratch()
      expect(refs.map((r) => r.id)).toEqual([b.id, a.id])
    } finally {
      vi.useRealTimers()
    }
  })

  it('list-by-book returns only that book\'s sessions', () => {
    const bookRoot = join(tmp, 'mybook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    store.createInBook({ bookRoot, bookId: 'book-A' })
    store.createScratch({})
    const refs = store.listByBook({ bookRoot, bookId: 'book-A' })
    expect(refs.length).toBe(1)
    expect(refs[0]!.bookId).toBe('book-A')
  })

  it('read returns full Session including messages and events', () => {
    const ref = store.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })
    expect(session).not.toBeNull()
    expect(session!.id).toBe(ref.id)
    expect(session!.messages).toEqual([])
    expect(session!.events).toEqual([])
  })

  it('read returns null for unknown id', () => {
    const session = store.read({ id: 'session-doesnotexist-123456', scope: 'scratch' })
    expect(session).toBeNull()
  })

  it('runtime-validates and restores the V2 Foundation evidence checkpoint', () => {
    const ref = store.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const interview = createFoundationInterview({
      messages: session.messages,
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    store.setFoundationInterview({ id: ref.id, scope: 'scratch', interview })

    const restored = new SessionStore({ scratchRoot: scratchDir })
      .read({ id: ref.id, scope: 'scratch' })
    expect(restored?.foundationInterview).toMatchObject({
      version: 2,
      id: interview.id,
      evidenceArchive: { version: 1, completeness: 'complete' },
      briefHistory: [],
    })
  })

  it('restores a V2 Brief marked needs_review without unresolved comments', () => {
    const ref = store.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const interview = createFoundationInterview({
      messages: session.messages,
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const brief = createFoundationBriefV2(
      interview,
      { sourceSummary: '来源', narrativeSummary: '摘要' },
      [],
      'a'.repeat(64),
    )
    store.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: {
        ...interview,
        status: 'ready',
        briefDraft: { ...brief, reviewState: 'needs_review' },
      },
    })

    expect(new SessionStore({ scratchRoot: scratchDir })
      .read({ id: ref.id, scope: 'scratch' })?.foundationInterview?.briefDraft)
      .toMatchObject({ version: 2, reviewState: 'needs_review', unresolvedCommentIds: [] })
  })

  it('isolates Foundation state when a persisted V2 Brief omits a nonempty comment resolution', () => {
    const ref = store.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const interview = createFoundationInterview({
      messages: session.messages,
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const decided = {
      ...interview,
      anchors: {
        ...interview.anchors,
        premise_hook: {
          ...interview.anchors.premise_hook,
          status: 'custom' as const,
          customText: '调查神籍司',
          reason: '沿用前面调查味重的方案',
        },
      },
    }
    const invalidBrief = createFoundationBriefV2(
      decided,
      { sourceSummary: '来源', narrativeSummary: '摘要' },
      [],
      'b'.repeat(64),
    )
    store.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: { ...decided, status: 'ready', briefDraft: invalidBrief },
    })

    const recovered = new SessionStore({ scratchRoot: scratchDir })
      .read({ id: ref.id, scope: 'scratch' })
    expect(recovered?.foundationInterview).toBeUndefined()
    expect(recovered?.foundationRecoveryError).toContain('已隔离')
    expect(recovered?.foundationRecovery).toMatchObject({ backupStatus: 'verified' })
  })

  it('isolates a corrupt Foundation evidence archive without dropping the Scratch session', () => {
    const ref = store.createScratch({})
    const path = join(scratchDir, `${ref.id}.json`)
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    raw['foundationInterview'] = {
      version: 2,
      id: 'foundation-corrupt',
      status: 'ready',
      sourceSnapshot: [],
      sourceHash: 'hash',
      sourceMessageIds: [],
      model: { providerId: 'codex', modelSlug: 'gpt-5.6' },
      cacheLineageId: 'cache-corrupt',
      anchors: {},
      negativePreferences: [],
      usage: {},
      usageLineages: [],
      evidenceArchive: {
        version: 1,
        completeness: 'complete',
        nextSequence: 2,
        artifacts: [{ artifactId: 'forged-without-hash' }],
      },
      briefHistory: [],
      createdAt: '2026-08-02T00:00:00.000Z',
      updatedAt: '2026-08-02T00:00:00.000Z',
    }
    writeFileSync(path, JSON.stringify(raw), 'utf8')
    const recovered = store.read({ id: ref.id, scope: 'scratch' })
    expect(recovered?.foundationInterview).toBeUndefined()
    expect(recovered?.foundationRecoveryError).toContain('已隔离')
    expect(recovered?.foundationRecovery).toMatchObject({ backupStatus: 'verified' })
  })

  it('isolates tampered evidence while preserving ordinary Scratch messages', () => {
    const ref = store.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '旧神父负责保管神籍注销册。',
      assistantText: '先把这条材料归档。',
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    store.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: createFoundationInterview({
        messages: session.messages,
        providerId: 'codex',
        modelSlug: 'gpt-5.6',
      }),
    })
    const path = join(scratchDir, `${ref.id}.json`)
    const raw = JSON.parse(readFileSync(path, 'utf8')) as {
      foundationInterview: {
        evidenceArchive: { artifacts: Array<{ content: string }> }
      }
    }
    raw.foundationInterview.evidenceArchive.artifacts[0]!.content = '被篡改的证据正文'
    writeFileSync(path, JSON.stringify(raw), 'utf8')

    const recovered = store.read({ id: ref.id, scope: 'scratch' })
    expect(recovered?.foundationInterview).toBeUndefined()
    expect(recovered?.foundationRecoveryError).toContain('已隔离')
    expect(recovered?.foundationRecovery).toMatchObject({ backupStatus: 'verified' })
    expect(recovered?.messages.map((candidate) => candidate.content)).toEqual([
      '旧神父负责保管神籍注销册。',
      '先把这条材料归档。',
    ])
    const recoveryDir = join(scratchDir, '.foundation-recovery')
    const recoveryFiles = readdirSync(recoveryDir)
    expect(recoveryFiles).toHaveLength(1)
    expect(readFileSync(join(recoveryDir, recoveryFiles[0]!), 'utf8'))
      .toContain('被篡改的证据正文')

    const quarantinedPrimary = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    expect(quarantinedPrimary['foundationInterview']).toBeUndefined()
    expect(quarantinedPrimary['foundationRecovery']).toMatchObject({ backupStatus: 'verified' })
    expect(String(quarantinedPrimary['foundationRecoveryError'])).not.toContain(recoveryDir)

    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '隔离后继续讨论',
      assistantText: '普通对话仍然可用。',
    })
    expect(readdirSync(recoveryDir)).toEqual(recoveryFiles)

    const continued = store.read({ id: ref.id, scope: 'scratch' })!
    store.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: createFoundationInterview({
        messages: continued.messages,
        providerId: 'codex',
        modelSlug: 'gpt-5.6',
      }),
    })
    const restarted = store.read({ id: ref.id, scope: 'scratch' })
    expect(restarted?.foundationRecoveryError).toBeUndefined()
    expect(restarted?.foundationInterview).toBeDefined()
    expect(readdirSync(recoveryDir)).toEqual(recoveryFiles)
  })

  it('isolates a lifecycle artifact whose embedded Brief no longer matches its content hash', () => {
    const ref = store.createScratch({})
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    const interview = createFoundationInterview({
      messages: session.messages,
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const brief = createFoundationBriefV2(
      interview,
      { sourceSummary: '来源', narrativeSummary: '原始摘要' },
      [],
      'c'.repeat(64),
    )
    const migrated = withFoundationBriefLifecycle({
      ...session,
      foundationInterview: { ...interview, status: 'ready', briefDraft: brief },
    })
    store.setFoundationInterview({
      id: ref.id,
      scope: 'scratch',
      interview: migrated.foundationInterview,
    })
    const path = join(scratchDir, `${ref.id}.json`)
    const raw = JSON.parse(readFileSync(path, 'utf8')) as {
      foundationInterview: {
        briefLifecycle: { artifacts: Array<{ brief: { narrativeSummary: string } }> }
      }
    }
    raw.foundationInterview.briefLifecycle.artifacts[0]!.brief.narrativeSummary = '篡改后的摘要'
    writeFileSync(path, JSON.stringify(raw), 'utf8')

    const recovered = store.read({ id: ref.id, scope: 'scratch' })
    expect(recovered?.foundationInterview).toBeUndefined()
    expect(recovered?.foundationRecovery).toMatchObject({ backupStatus: 'verified' })
    expect(recovered?.foundationRecoveryError).not.toContain('.foundation-recovery')
  })

  it('restores a verified Foundation backup without rolling back newer Scratch messages', () => {
    const ref = store.createScratch({})
    const path = join(scratchDir, `${ref.id}.json`)
    const foundationInterview = createFoundationInterview({
      messages: [],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const recoveryId = installRecoveryFixture(path, foundationInterview)

    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '隔离后追加的材料',
      assistantText: '这条对话必须保留。',
    })
    const restored = store.recoverFoundation({
      id: ref.id,
      scope: 'scratch',
      recoveryId,
    })

    expect(restored.foundationInterview?.id).toBe(foundationInterview.id)
    expect(restored.messages.map((message) => message.content)).toEqual([
      '隔离后追加的材料',
      '这条对话必须保留。',
    ])
    expect(restored.foundationRecovery).toBeUndefined()
    expect(restored.foundationRecoveryError).toBeUndefined()
    expect(store.recoverFoundation({
      id: ref.id,
      scope: 'scratch',
      recoveryId,
    }).foundationInterview?.id).toBe(foundationInterview.id)
  })

  it('migrates a legacy path-bearing quarantine marker and truncated backup name', () => {
    const ref = store.createScratch({})
    const path = join(scratchDir, `${ref.id}.json`)
    const foundationInterview = createFoundationInterview({
      messages: [],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const recoveryId = installRecoveryFixture(path, foundationInterview, { legacy: true })

    const migrated = store.read({ id: ref.id, scope: 'scratch' })
    expect(migrated?.foundationRecovery).toEqual({
      version: 1,
      reason: 'validation_failed',
      quarantinedAt: '2026-08-03T00:00:00.000Z',
      backupStatus: 'verified',
      recoveryId,
    })
    expect(migrated?.foundationRecoveryError).not.toContain('.foundation-recovery')
    expect(store.recoverFoundation({
      id: ref.id,
      scope: 'scratch',
      recoveryId,
    }).foundationInterview?.id).toBe(foundationInterview.id)
  })

  it('refuses a tampered recovery envelope without replacing the current transcript', () => {
    const ref = store.createScratch({})
    const path = join(scratchDir, `${ref.id}.json`)
    const foundationInterview = createFoundationInterview({
      messages: [],
      providerId: 'codex',
      modelSlug: 'gpt-5.6',
    })
    const recoveryId = installRecoveryFixture(path, foundationInterview)
    const recoveryPath = join(
      scratchDir,
      '.foundation-recovery',
      `${ref.id}-${recoveryId}.json`,
    )
    const envelope = JSON.parse(readFileSync(recoveryPath, 'utf8')) as Record<string, unknown>
    envelope['sourceSessionPath'] = join(tmp, 'different-session.json')
    writeFileSync(recoveryPath, JSON.stringify(envelope, null, 2), 'utf8')

    expect(() => store.recoverFoundation({
      id: ref.id,
      scope: 'scratch',
      recoveryId,
    })).toThrow(/recovery state has changed|missing|integrity/i)
    const current = store.read({ id: ref.id, scope: 'scratch' })
    expect(current?.foundationInterview).toBeUndefined()
    expect(current?.foundationRecovery?.backupStatus).toBe('unavailable')
  })

  it('keeps an unavailable quarantine read-only until the explicit restart OCap clears it', () => {
    const ref = store.createScratch({})
    const path = join(scratchDir, `${ref.id}.json`)
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    raw['foundationRecovery'] = {
      version: 1,
      reason: 'validation_failed',
      quarantinedAt: '2026-08-03T00:00:00.000Z',
      backupStatus: 'unavailable',
    }
    raw['foundationRecoveryError'] = 'Foundation state quarantined'
    writeFileSync(path, JSON.stringify(raw, null, 2), 'utf8')

    expect(() => store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '这条写入不能绕过隔离状态',
      assistantText: 'blocked',
    })).toThrow(/backup is unavailable/i)
    expect(store.read({ id: ref.id, scope: 'scratch' })?.messages).toHaveLength(0)

    const restarted = store.clearFoundationRecovery({
      id: ref.id,
      scope: 'scratch',
    })
    expect(restarted.foundationRecovery).toBeUndefined()
    expect(restarted.foundationRecoveryError).toBeUndefined()

    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '显式重开后允许继续',
      assistantText: 'ok',
    })
    expect(store.read({ id: ref.id, scope: 'scratch' })?.messages).toHaveLength(2)
  })

  it('appendMessages adds user + assistant msgs, fires title autogen on first user msg', () => {
    const ref = store.createScratch({})
    const result = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: '帮我看一下这段过渡',
      assistantText: '试试以物写心',
      assistantTokens: { prompt: 12, completion: 8 },
      llmCallDetail: { model: 'gpt-mock', latencyMs: 1100, tokens: { prompt: 12, completion: 8 } },
    })
    expect(result.userMsg.role).toBe('user')
    expect(result.assistantMsg.role).toBe('assistant')
    expect(result.assistantMsg.tokens).toEqual({ prompt: 12, completion: 8 })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.messages.length).toBe(2)
    expect(session.events.length).toBe(3) // user-message, assistant-message, llm-call
    expect(session.title).toBe('帮我看一下这段过渡') // autogen from first user msg (<24 chars)
  })

  it('appendMessages persists metadata on the user message only', () => {
    const ref = store.createScratch({})
    const { userMsg, assistantMsg } = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'use this model',
      assistantText: 'reply',
      userMetadata: {
        modelOverride: 'openai::gpt-5',
        reasoningLevel: 'high',
      },
    })

    expect(userMsg.metadata).toEqual({
      modelOverride: 'openai::gpt-5',
      reasoningLevel: 'high',
    })
    expect(assistantMsg.metadata).toBeUndefined()
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.messages[0]!.metadata).toEqual(userMsg.metadata)
    expect(session.messages[1]!.metadata).toBeUndefined()
  })

  it('dropMessagesAfter inclusive=false keeps target and drops messages after it', () => {
    const ref = store.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u1',
      assistantText: 'a1',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u2',
      assistantText: 'a2',
    })
    const before = store.read({ id: ref.id, scope: 'scratch' })!
    const targetId = before.messages[2]!.id
    const droppedId = before.messages[3]!.id

    store.dropMessagesAfter({
      id: ref.id,
      scope: 'scratch',
      messageId: targetId,
      inclusive: false,
    })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.messages.map((m) => m.content)).toEqual(['u1', 'a1', 'u2'])
    expect(session.events.some((e) => e.refMessageId === droppedId)).toBe(false)
    expect(session.events.some((e) => e.refMessageId === targetId)).toBe(true)
  })

  it('dropMessagesAfter inclusive=true drops the target and everything after it', () => {
    const ref = store.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u1',
      assistantText: 'a1',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'u2',
      assistantText: 'a2',
    })
    const before = store.read({ id: ref.id, scope: 'scratch' })!
    const targetId = before.messages[2]!.id
    const afterTargetId = before.messages[3]!.id

    store.dropMessagesAfter({
      id: ref.id,
      scope: 'scratch',
      messageId: targetId,
      inclusive: true,
    })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.messages.map((m) => m.content)).toEqual(['u1', 'a1'])
    expect(session.events.some((e) => e.refMessageId === targetId)).toBe(false)
    expect(session.events.some((e) => e.refMessageId === afterTargetId)).toBe(false)
  })

  it('dropMessagesAfter throws for unknown messageId', () => {
    const ref = store.createScratch({})
    expect(() =>
      store.dropMessagesAfter({
        id: ref.id,
        scope: 'scratch',
        messageId: 'msg-missing-123',
        inclusive: false,
      }),
    ).toThrow(/message not found/i)
  })

  it('updateMessageContent mutates content and bumps updatedAt while preserving other fields', () => {
    const ref = store.createScratch({})
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'old content',
      assistantText: 'reply',
    })
    const before = store.read({ id: ref.id, scope: 'scratch' })!
    const target = before.messages[0]!

    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'))
      store.updateMessageContent({
        id: ref.id,
        scope: 'scratch',
        messageId: target.id,
        newContent: 'new content',
      })
    } finally {
      vi.useRealTimers()
    }

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.updatedAt).not.toBe(before.updatedAt)
    expect(session.messages[0]).toEqual({
      ...target,
      content: 'new content',
    })
  })

  it('appendAssistantOnly appends one assistant message and two events', () => {
    const ref = store.createScratch({})
    const assistantMsg = store.appendAssistantOnly({
      id: ref.id,
      scope: 'scratch',
      assistantText: 'assistant only',
      assistantTokens: { prompt: 3, completion: 4 },
      llmCallDetail: {
        model: 'gpt-mock',
        latencyMs: 42,
        tokens: { prompt: 3, completion: 4 },
      },
    })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(assistantMsg).toEqual(session.messages[0])
    expect(session.messages).toHaveLength(1)
    expect(session.messages[0]).toEqual(
      expect.objectContaining({
        id: assistantMsg.id,
        role: 'assistant',
        content: 'assistant only',
        tokens: { prompt: 3, completion: 4 },
      }),
    )
    expect(session.events).toHaveLength(2)
    expect(session.events.map((e) => e.type)).toEqual(['assistant-message', 'llm-call'])
    expect(session.events.every((e) => e.refMessageId === assistantMsg.id)).toBe(true)
  })

  it('appendAssistantOnly with versionGroupId tags new msg and sets activeVersionByGroup', () => {
    const ref = store.createScratch({})
    const msg = store.appendAssistantOnly({
      id: ref.id,
      scope: 'scratch',
      assistantText: 'v1',
      versionGroupId: 'grp-001',
      versionIndex: 0,
    })

    expect(msg.versionGroupId).toBe('grp-001')
    expect(msg.versionIndex).toBe(0)
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.activeVersionByGroup?.['grp-001']).toBe(0)
  })

  it('appendAssistantOnly without versionGroupId leaves activeVersionByGroup unchanged', () => {
    const ref = store.createScratch({})
    store.appendAssistantOnly({
      id: ref.id,
      scope: 'scratch',
      assistantText: 'plain',
    })

    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.activeVersionByGroup ?? {}).toEqual({})
  })

  it('setActiveVersion mutates activeVersionByGroup and bumps updatedAt', async () => {
    const ref = store.createScratch({})
    store.appendAssistantOnly({
      id: ref.id,
      scope: 'scratch',
      assistantText: 'v1',
      versionGroupId: 'grp-x',
      versionIndex: 0,
    })
    store.appendAssistantOnly({
      id: ref.id,
      scope: 'scratch',
      assistantText: 'v2',
      versionGroupId: 'grp-x',
      versionIndex: 1,
    })
    const before = store.read({ id: ref.id, scope: 'scratch' })!

    await new Promise((r) => setTimeout(r, 5))
    store.setActiveVersion({
      id: ref.id,
      scope: 'scratch',
      versionGroupId: 'grp-x',
      versionIndex: 0,
    })

    const after = store.read({ id: ref.id, scope: 'scratch' })!
    expect(after.activeVersionByGroup?.['grp-x']).toBe(0)
    expect(after.updatedAt > before.updatedAt).toBe(true)
  })

  it('setActiveVersion throws when no message has that versionIndex in the group', () => {
    const ref = store.createScratch({})
    store.appendAssistantOnly({
      id: ref.id,
      scope: 'scratch',
      assistantText: 'only',
      versionGroupId: 'grp-y',
      versionIndex: 0,
    })

    expect(() =>
      store.setActiveVersion({
        id: ref.id,
        scope: 'scratch',
        versionGroupId: 'grp-y',
        versionIndex: 5,
      }),
    ).toThrow()
  })

  it('dropMessagesAfter cleans activeVersionByGroup entries whose groupIds vanish entirely', () => {
    const ref = store.createScratch({})
    const { userMsg } = store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'hi',
      assistantText: 'reply',
    })
    store.appendAssistantOnly({
      id: ref.id,
      scope: 'scratch',
      assistantText: 'v2',
      versionGroupId: 'grp-z',
      versionIndex: 0,
    })
    store.appendAssistantOnly({
      id: ref.id,
      scope: 'scratch',
      assistantText: 'v3',
      versionGroupId: 'grp-z',
      versionIndex: 1,
    })
    expect(store.read({ id: ref.id, scope: 'scratch' })!.activeVersionByGroup?.['grp-z']).toBe(1)

    store.dropMessagesAfter({
      id: ref.id,
      scope: 'scratch',
      messageId: userMsg.id,
      inclusive: false,
    })

    const final = store.read({ id: ref.id, scope: 'scratch' })!
    expect(final.messages.filter((m) => m.role === 'assistant').length).toBe(0)
    expect(final.activeVersionByGroup?.['grp-z']).toBeUndefined()
  })

  it('appendMessages truncates long titles to 24 chars + ellipsis', () => {
    const ref = store.createScratch({})
    const longText = '这是一段非常非常非常非常非常非常长的初始用户消息，远远超过24字符'
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: longText,
      assistantText: 'reply',
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title.length).toBe(25) // 24 chars + ellipsis
    expect(session.title.endsWith('…')).toBe(true)
  })

  it('does NOT change title if title is already user-set (not "untitled")', () => {
    const ref = store.createScratch({ title: 'my custom name' })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'something',
      assistantText: 'reply',
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('my custom name')
  })

  it('rename updates title and returns updated ref', () => {
    const ref = store.createScratch({})
    const renamed = store.rename({ id: ref.id, scope: 'scratch', title: 'new title' })
    expect(renamed.title).toBe('new title')
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('new title')
  })

  it('delete removes the file and subsequent read returns null', () => {
    const ref = store.createScratch({})
    const path = join(scratchDir, `${ref.id}.json`)
    expect(existsSync(path)).toBe(true)
    store.delete({ id: ref.id, scope: 'scratch' })
    expect(existsSync(path)).toBe(false)
    expect(store.read({ id: ref.id, scope: 'scratch' })).toBeNull()
  })

  it('moveScratchToBook moves the file and updates scope/bookId in JSON', () => {
    const ref = store.createScratch({})
    const bookRoot = join(tmp, 'newbook')
    mkdirSync(join(bookRoot, '.swarm'), { recursive: true })
    store.moveScratchToBook({ id: ref.id, bookRoot, bookId: 'book-NEW' })
    expect(existsSync(join(scratchDir, `${ref.id}.json`))).toBe(false)
    const moved = store.read({ id: ref.id, scope: 'book', bookRoot })
    expect(moved).not.toBeNull()
    expect(moved!.bookId).toBe('book-NEW')
    expect(moved!.scope).toBe('book')
    expect(moved!.systemPromptKey).toBe('book-revision')
  })

  it('returns null for corrupted JSON files (does not throw)', () => {
    const id = 'session-corrupt-123456'
    mkdirSync(scratchDir, { recursive: true })
    writeFileSync(join(scratchDir, `${id}.json`), '{not valid json')
    const session = store.read({ id, scope: 'scratch' })
    expect(session).toBeNull()
  })

  it('rejects ids with path traversal characters', () => {
    expect(() => store.read({ id: '../../../etc/passwd', scope: 'scratch' })).toThrow(/Invalid session id/)
    expect(() => store.read({ id: 'session-../../bad', scope: 'scratch' })).toThrow(/Invalid session id/)
    expect(() => store.delete({ id: 'session/../bad', scope: 'scratch' })).toThrow(/Invalid session id/)
    expect(() => store.rename({ id: '', scope: 'scratch', title: 'x' })).toThrow(/Invalid session id/)
  })

  // P5-6 residual — /clear slash backing store
  it('clearMessages empties messages, resets activeVersionByGroup, preserves events + title (P5-6)', () => {
    const ref = store.createScratch({ title: 'before' })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'hi',
      assistantText: 'hello back',
    })
    store.appendMessages({
      id: ref.id,
      scope: 'scratch',
      userText: 'q2',
      assistantText: 'a2',
    })
    const before = store.read({ id: ref.id, scope: 'scratch' })!
    expect(before.messages.length).toBeGreaterThan(0)
    expect(before.events.length).toBeGreaterThan(0)
    const beforeUpdatedAt = before.updatedAt

    // Force a sub-millisecond tick so updatedAt strictly advances on Windows.
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        const updatedRef = store.clearMessages({ id: ref.id, scope: 'scratch' })
        const after = store.read({ id: ref.id, scope: 'scratch' })!
        expect(after.messages).toEqual([])
        expect(after.activeVersionByGroup).toEqual({})
        expect(after.events.length).toBe(before.events.length)
        expect(after.title).toBe(before.title)
        expect(after.updatedAt).not.toBe(beforeUpdatedAt)
        expect(updatedRef.id).toBe(ref.id)
        expect(updatedRef.messageCount).toBe(0)
        resolve()
      }, 5)
    })
  })

  it('clearMessages throws for unknown session id (P5-6)', () => {
    expect(() => store.clearMessages({ id: 'session-doesnotexist', scope: 'scratch' })).toThrow()
  })

  // P5-4 T2: legacy session JSON persisted before P5-1 added the cost
  // field must load cleanly with `cost === undefined` (NOT 0, NOT NaN,
  // NOT thrown). Backward-compat for sessions on disk pre-cost-tracking.
  it('loads legacy session JSON with assistant messages missing cost field (P5-4 T2)', () => {
    const ref = store.createScratch({})
    const legacyJsonPath = join(scratchDir, `${ref.id}.json`)
    const legacy: Session = {
      id: ref.id,
      title: 'legacy',
      bookId: null,
      scope: 'scratch' as SessionScope,
      systemPromptKey: 'scratch-brainstorm',
      createdAt: '2025-12-01T00:00:00.000Z',
      updatedAt: '2025-12-01T00:00:00.000Z',
      messages: [
        {
          id: 'msg-legacy-1',
          role: 'assistant',
          content: 'Hello from the past.',
          createdAt: '2025-12-01T00:00:00.000Z',
          tokens: { prompt: 5, completion: 3 },
          // intentionally no `cost` field
        },
      ],
      events: [],
    }
    writeFileSync(legacyJsonPath, JSON.stringify(legacy, null, 2), 'utf-8')

    const loaded = store.read({ id: ref.id, scope: 'scratch' })!
    expect(loaded.messages[0]!.cost).toBeUndefined()
    expect(loaded.messages[0]!.tokens).toEqual({ prompt: 5, completion: 3 })
    expect(loaded.messages[0]!.content).toBe('Hello from the past.')
  })
})

const pendingAssistantTmpDirs: string[] = []

type LooseMessageMetadata = {
  modelOverride?: string
  reasoningLevel?: string
  respondedModel?: string
}

type TestMessages = {
  length: number
  [index: number]: ChatMessage & { cost?: number }
}

type TestSession = Omit<Session, 'messages'> & {
  messages: TestMessages
}

type TestBeginPendingAssistantInput = {
  id: string
  scope: SessionScope
  bookRoot?: string
  userText: string
  userMetadata?: LooseMessageMetadata
  assistantId?: string
}

type TestFinalizePendingAssistantInput = {
  id: string
  scope?: SessionScope
  bookRoot?: string
  assistantMsgId: string
  segments: ChatSegment[]
  tokens?: { prompt: number; completion: number }
  cost?: number
  llmCallDetail?: SessionEvent['detail']
  assistantMetadata?: LooseMessageMetadata
  outcome:
    | { kind: 'ok'; finish?: ChatMessage['finish'] }
    | { kind: 'aborted' }
    | { kind: 'error'; message: string }
}

type PendingAssistantTestStore = {
  createSession(input: { scope: 'scratch'; title?: string }): Promise<TestSession>
  getSession(id: string): TestSession
  appendMessages: SessionStore['appendMessages']
  beginPendingAssistant(input: TestBeginPendingAssistantInput): ReturnType<SessionStore['beginPendingAssistant']>
  beginPendingAssistantOnly: SessionStore['beginPendingAssistantOnly']
  finalizePendingAssistant(input: TestFinalizePendingAssistantInput): void
}

afterEach(() => {
  for (const dir of pendingAssistantTmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function createStore(): Promise<PendingAssistantTestStore> {
  const tmp = mkdtempSync(join(tmpdir(), 'muses-session-pending-test-'))
  pendingAssistantTmpDirs.push(tmp)
  const scratchDir = join(tmp, 'scratch-sessions')
  const store = new SessionStore({ scratchRoot: scratchDir })

  return {
    async createSession(input) {
      const ref = store.createScratch(input.title !== undefined ? { title: input.title } : {})
      const session = store.read({ id: ref.id, scope: input.scope })
      if (!session) throw new Error(`Session not found: ${ref.id}`)
      return session as TestSession
    },
    getSession(id) {
      const session = store.read({ id, scope: 'scratch' })
      if (!session) throw new Error(`Session not found: ${id}`)
      return session as TestSession
    },
    appendMessages: store.appendMessages.bind(store),
    beginPendingAssistant(input) {
      return store.beginPendingAssistant(
        input as Parameters<SessionStore['beginPendingAssistant']>[0],
      )
    },
    beginPendingAssistantOnly: store.beginPendingAssistantOnly.bind(store),
    finalizePendingAssistant(input) {
      store.finalizePendingAssistant({
        scope: 'scratch',
        ...input,
      } as Parameters<SessionStore['finalizePendingAssistant']>[0])
    },
  }
}

describe('beginPendingAssistant', () => {
  it('atomically writes user message + pending assistant placeholder; returns both ids', async () => {
    const store = await createStore()  // existing helper; uses scratch scope by default
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { userMsgId, assistantMsgId } = store.beginPendingAssistant({
      id: session.id,
      scope: 'scratch',
      userText: '你好',
      userMetadata: { modelOverride: 'p:m' },
    })
    expect(userMsgId).toBeTruthy()
    expect(assistantMsgId).toBeTruthy()
    const after = store.getSession(session.id)
    expect(after.messages).toHaveLength(2)
    expect(after.messages[0]!).toMatchObject({
      id: userMsgId, role: 'user', content: '你好',
      metadata: { modelOverride: 'p:m' },
    })
    expect(after.messages[1]!).toMatchObject({
      id: assistantMsgId, role: 'assistant', content: '', pending: true,
    })
    expect(after.messages[1]!.segments).toEqual([])
  })

  it('pushes user-message + assistant-message session events (parity with appendMessages)', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { userMsgId, assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'hi',
    })
    const after = store.getSession(session.id)
    const eventTypes = after.events.map((e) => e.type)
    expect(eventTypes).toEqual(['user-message', 'assistant-message'])
    expect(after.events[0]!.refMessageId).toBe(userMsgId)
    expect(after.events[1]!.refMessageId).toBe(assistantMsgId)
  })

  it('derives session title from first user message when session is still untitled', async () => {
    const store = await createStore()
    // Untitled session
    const session = await store.createSession({ scope: 'scratch' })
    expect(store.getSession(session.id).title).toBe('untitled')
    store.beginPendingAssistant({
      id: session.id, scope: 'scratch',
      userText: 'How does P5-3 streaming work?',
    })
    const title = store.getSession(session.id).title
    expect(title).not.toBe('untitled')
    expect(title.length).toBeGreaterThan(0)
  })
})

describe('finalizePendingAssistant', () => {
  it('replaces pending placeholder content/segments and clears pending flag on OK outcome', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [
        { kind: 'thinking', text: 'reasoning' },
        { kind: 'text', text: 'answer' },
      ],
      tokens: { prompt: 1, completion: 2 },
      cost: 0.0001,
      assistantMetadata: { respondedModel: 'p:m' },
      outcome: { kind: 'ok' },
    })
    const after = store.getSession(session.id)
    const msg = after.messages[1]!
    expect(msg.pending).toBe(false)
    expect(msg.aborted).toBeUndefined()
    expect(msg.error).toBeUndefined()
    expect(msg.content).toBe('answer')  // derived from text segments
    expect(msg.segments).toEqual([
      { kind: 'thinking', text: 'reasoning' },
      { kind: 'text', text: 'answer' },
    ])
    expect(msg.tokens).toEqual({ prompt: 1, completion: 2 })
    expect(msg.cost).toBe(0.0001)
    expect(msg.metadata?.respondedModel).toBe('p:m')
  })

  it('marks aborted=true on aborted outcome, preserving partial segments', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [{ kind: 'text', text: 'partial...' }],
      outcome: { kind: 'aborted' },
    })
    const msg = store.getSession(session.id).messages[1]!
    expect(msg.aborted).toBe(true)
    expect(msg.pending).toBe(false)
    expect(msg.content).toBe('partial...')
  })

  it('marks error=msg on error outcome', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [],
      outcome: { kind: 'error', message: 'rate limited' },
    })
    const msg = store.getSession(session.id).messages[1]!
    expect(msg.error).toBe('rate limited')
    expect(msg.pending).toBe(false)
  })

  it('beginPendingAssistantOnly writes only assistant pending (used by regenerate/edit paths)', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    // seed an existing message pair
    store.appendMessages({ id: session.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    const before = store.getSession(session.id).messages.length
    const { assistantMsgId } = store.beginPendingAssistantOnly({
      id: session.id, scope: 'scratch',
    })
    const after = store.getSession(session.id)
    expect(after.messages.length).toBe(before + 1)
    const tail = after.messages[after.messages.length - 1]!
    expect(tail.id).toBe(assistantMsgId)
    expect(tail.role).toBe('assistant')
    expect(tail.pending).toBe(true)
  })

  it('beginPendingAssistantOnly pushes an assistant-message event (parity with appendAssistantOnly)', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    store.appendMessages({ id: session.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    const eventsBefore = store.getSession(session.id).events.length
    const { assistantMsgId } = store.beginPendingAssistantOnly({
      id: session.id, scope: 'scratch',
    })
    const after = store.getSession(session.id)
    expect(after.events.length).toBe(eventsBefore + 1)
    const newEv = after.events[after.events.length - 1]!
    expect(newEv.type).toBe('assistant-message')
    expect(newEv.refMessageId).toBe(assistantMsgId)
  })

  it('finalizePendingAssistant on ok outcome bumps activeVersionByGroup when versionGroupId set', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistantOnly({
      id: session.id, scope: 'scratch',
      versionGroupId: 'grp-y', versionIndex: 2,
    })
    expect(store.getSession(session.id).activeVersionByGroup ?? {}).toEqual({})
    store.finalizePendingAssistant({
      id: session.id, scope: 'scratch',
      assistantMsgId,
      segments: [{ kind: 'text', text: 'ok' }],
      outcome: { kind: 'ok' },
    })
    expect(store.getSession(session.id).activeVersionByGroup?.['grp-y']).toBe(2)
  })

  it('finalizePendingAssistant on aborted outcome leaves activeVersionByGroup unchanged', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistantOnly({
      id: session.id, scope: 'scratch',
      versionGroupId: 'grp-z', versionIndex: 1,
    })
    store.finalizePendingAssistant({
      id: session.id, scope: 'scratch',
      assistantMsgId,
      segments: [{ kind: 'text', text: 'partial' }],
      outcome: { kind: 'aborted' },
    })
    expect(store.getSession(session.id).activeVersionByGroup ?? {}).toEqual({})
  })

  it('finalizePendingAssistant without versionGroupId never touches activeVersionByGroup', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id, scope: 'scratch',
      assistantMsgId,
      segments: [{ kind: 'text', text: 'a' }],
      outcome: { kind: 'ok' },
    })
    expect(store.getSession(session.id).activeVersionByGroup ?? {}).toEqual({})
  })
})

describe('SessionStore auto title (Ship 1)', () => {
  let tmp: string
  let scratchDir: string
  let store: SessionStore

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-session-autotitle-test-'))
    scratchDir = join(tmp, 'scratch-sessions')
    store = new SessionStore({ scratchRoot: scratchDir })
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('appendMessages on an untitled session derives the placeholder AND flags titleAuto', () => {
    const ref = store.createScratch({})
    store.appendMessages({
      id: ref.id, scope: 'scratch',
      userText: '帮我看看这个开头', assistantText: 'reply',
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('帮我看看这个开头')
    expect(session.titleAuto).toBe(true)
  })

  it('beginPendingAssistant on an untitled session keeps parity (placeholder + titleAuto)', () => {
    const ref = store.createScratch({})
    store.beginPendingAssistant({ id: ref.id, scope: 'scratch', userText: '讲讲大纲结构' })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('讲讲大纲结构')
    expect(session.titleAuto).toBe(true)
  })

  it('an explicit creation title is treated as manual: no placeholder, no titleAuto', () => {
    const ref = store.createScratch({ title: '我的设定讨论' })
    store.appendMessages({
      id: ref.id, scope: 'scratch',
      userText: 'something', assistantText: 'reply',
    })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('我的设定讨论')
    expect(session.titleAuto).toBeUndefined()
  })

  it('rename flips titleAuto to false (manual wins forever) and persists it', () => {
    const ref = store.createScratch({})
    store.appendMessages({ id: ref.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    expect(store.read({ id: ref.id, scope: 'scratch' })!.titleAuto).toBe(true)
    store.rename({ id: ref.id, scope: 'scratch', title: '手动标题' })
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('手动标题')
    expect(session.titleAuto).toBe(false)
  })

  it('setAutoTitle replaces an auto-flagged title and locks titleAuto (one-shot spent)', () => {
    const ref = store.createScratch({})
    store.appendMessages({ id: ref.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    const updated = store.setAutoTitle({ id: ref.id, scope: 'scratch', title: '龙族复仇计划' })
    expect(updated).not.toBeNull()
    expect(updated!.title).toBe('龙族复仇计划')
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('龙族复仇计划')
    expect(session.titleAuto).toBe(false)
  })

  it('setAutoTitle refuses when titleAuto is false (manual rename wins)', () => {
    const ref = store.createScratch({})
    store.appendMessages({ id: ref.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    store.rename({ id: ref.id, scope: 'scratch', title: '手动标题' })
    const result = store.setAutoTitle({ id: ref.id, scope: 'scratch', title: '机器标题' })
    expect(result).toBeNull()
    expect(store.read({ id: ref.id, scope: 'scratch' })!.title).toBe('手动标题')
  })

  it('setAutoTitle refuses when titleAuto is absent (explicit-title / legacy session)', () => {
    const ref = store.createScratch({ title: '我的设定讨论' })
    store.appendMessages({ id: ref.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    const result = store.setAutoTitle({ id: ref.id, scope: 'scratch', title: '机器标题' })
    expect(result).toBeNull()
    expect(store.read({ id: ref.id, scope: 'scratch' })!.title).toBe('我的设定讨论')
  })

  it('setAutoTitle refuses a second call after a successful one (one-shot at store level)', () => {
    const ref = store.createScratch({})
    store.appendMessages({ id: ref.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    expect(store.setAutoTitle({ id: ref.id, scope: 'scratch', title: '第一个机器标题' })).not.toBeNull()
    expect(store.setAutoTitle({ id: ref.id, scope: 'scratch', title: '第二个机器标题' })).toBeNull()
    expect(store.read({ id: ref.id, scope: 'scratch' })!.title).toBe('第一个机器标题')
  })

  it('setAutoTitle sanitizes: first line only, wrappers stripped, whitespace collapsed', () => {
    const ref = store.createScratch({})
    store.appendMessages({ id: ref.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    const updated = store.setAutoTitle({
      id: ref.id, scope: 'scratch',
      title: '  《龙族  复仇计划》。\n这是模型多给的解释，必须被丢掉',
    })
    expect(updated!.title).toBe('龙族 复仇计划')
  })

  it('setAutoTitle enforces TITLE_MAX_LEN with the same ellipsis rule as deriveTitle', () => {
    const ref = store.createScratch({})
    store.appendMessages({ id: ref.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    const updated = store.setAutoTitle({
      id: ref.id, scope: 'scratch',
      title: '机器生成的一个标题'.repeat(3),
    })
    expect(updated!.title).toHaveLength(25) // 24 chars + ellipsis
    expect(updated!.title.endsWith('…')).toBe(true)
  })

  it('setAutoTitle keeps the placeholder when the model returns only punctuation/quotes/space', () => {
    const ref = store.createScratch({})
    store.appendMessages({ id: ref.id, scope: 'scratch', userText: '原占位', assistantText: 'a' })
    expect(store.setAutoTitle({ id: ref.id, scope: 'scratch', title: '「」' })).toBeNull()
    expect(store.setAutoTitle({ id: ref.id, scope: 'scratch', title: '。。。' })).toBeNull()
    expect(store.setAutoTitle({ id: ref.id, scope: 'scratch', title: '   ' })).toBeNull()
    const session = store.read({ id: ref.id, scope: 'scratch' })!
    expect(session.title).toBe('原占位')
    // A rejected write does not spend the flag — a later valid title still lands.
    expect(session.titleAuto).toBe(true)
  })

  it('a legacy on-disk session without titleAuto loads untouched and refuses setAutoTitle', () => {
    const ref = store.createScratch({})
    store.appendMessages({ id: ref.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
    // Simulate a legacy file: strip the field entirely.
    const path = join(scratchDir, `${ref.id}.json`)
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    delete raw['titleAuto']
    writeFileSync(path, JSON.stringify(raw, null, 2), 'utf8')
    const legacy = store.read({ id: ref.id, scope: 'scratch' })!
    expect(legacy.titleAuto).toBeUndefined()
    expect(store.setAutoTitle({ id: ref.id, scope: 'scratch', title: '机器标题' })).toBeNull()
    const after = store.read({ id: ref.id, scope: 'scratch' })!
    expect(after.title).toBe(legacy.title)
    expect(after.titleAuto).toBeUndefined()
  })
})

describe('Ship 2: legacy thinking segment load', () => {
  it('a persisted bare thinking segment (no title) loads unchanged', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-legacy-thinking-'))
    try {
      const scratchDir = join(tmp, 'scratch-sessions')
      const store = new SessionStore({ scratchRoot: scratchDir })
      const ref = store.createScratch({})
      const path = join(scratchDir, `${ref.id}.json`)
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      // A pre-Ship-2 assistant message: thinking segments had no `title` field.
      ;(raw['messages'] as unknown[]).push({
        id: 'msg-legacy',
        role: 'assistant',
        content: '答',
        createdAt: '2026-01-01T00:00:00.000Z',
        segments: [
          { kind: 'thinking', text: '旧式推理，没有标题' },
          { kind: 'text', text: '答' },
        ],
      })
      writeFileSync(path, JSON.stringify(raw, null, 2), 'utf8')
      const loaded = store.read({ id: ref.id, scope: 'scratch' })!
      const msg = loaded.messages.find((m) => m.id === 'msg-legacy')!
      expect(msg.segments).toEqual([
        { kind: 'thinking', text: '旧式推理，没有标题' },
        { kind: 'text', text: '答' },
      ])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('Ship 3: finalize finish mapping', () => {
  it('ok outcome without finish writes no finish field', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [{ kind: 'text', text: 'full answer' }],
      outcome: { kind: 'ok' },
    })
    const msg = store.getSession(session.id).messages[1]!
    expect(msg.pending).toBe(false)
    expect(msg.finish).toBeUndefined()
  })

  it('ok outcome carrying finish (length) persists it and survives reload', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [{ kind: 'text', text: 'truncated…' }],
      outcome: { kind: 'ok', finish: { status: 'length', stopReason: 'length' } },
    })
    const msg = store.getSession(session.id).messages[1]!
    expect(msg.pending).toBe(false)
    expect(msg.finish).toEqual({ status: 'length', stopReason: 'length' })
    // Reload from disk: the field round-trips.
    const reloaded = store.getSession(session.id).messages[1]!
    expect(reloaded.finish).toEqual({ status: 'length', stopReason: 'length' })
  })

  it('ok outcome carrying finish (degraded, no stopReason) persists status only', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [{ kind: 'text', text: 'fallback answer' }],
      outcome: { kind: 'ok', finish: { status: 'degraded' } },
    })
    expect(store.getSession(session.id).messages[1]!.finish).toEqual({ status: 'degraded' })
  })

  it('aborted outcome never gains a finish field', async () => {
    const store = await createStore()
    const session = await store.createSession({ scope: 'scratch', title: 't' })
    const { assistantMsgId } = store.beginPendingAssistant({
      id: session.id, scope: 'scratch', userText: 'q',
    })
    store.finalizePendingAssistant({
      id: session.id,
      assistantMsgId,
      segments: [{ kind: 'text', text: 'partial' }],
      outcome: { kind: 'aborted' },
    })
    expect(store.getSession(session.id).messages[1]!.finish).toBeUndefined()
  })
})

describe('Ship 3: orphan pending recovery at read time', () => {
  it('normalizes an orphan pending message in memory without rewriting the file', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-orphan-pending-'))
    try {
      const scratchDir = join(tmp, 'scratch-sessions')
      const store = new SessionStore({ scratchRoot: scratchDir })
      const ref = store.createScratch({})
      const path = join(scratchDir, `${ref.id}.json`)
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      // Crash artifact: the process died between beginPendingAssistant and
      // finalizePendingAssistant, leaving pending:true on disk forever. Never
      // begun in THIS process, so the store sees it as an orphan.
      ;(raw['messages'] as unknown[]).push(
        { id: 'msg-user', role: 'user', content: '问', createdAt: '2026-08-07T00:00:00.000Z' },
        {
          id: 'msg-orphan', role: 'assistant', content: '',
          createdAt: '2026-08-07T00:00:01.000Z', pending: true, segments: [],
        },
      )
      writeFileSync(path, JSON.stringify(raw, null, 2), 'utf8')

      const loaded = store.read({ id: ref.id, scope: 'scratch' })!
      const orphan = loaded.messages.find((m) => m.id === 'msg-orphan')!
      expect(orphan.pending).toBe(false)
      expect(orphan.aborted).toBe(true)
      expect(orphan.recovered).toBe(true)
      // Normal messages gain no new fields.
      const user = loaded.messages.find((m) => m.id === 'msg-user')!
      expect(user).toEqual({
        id: 'msg-user', role: 'user', content: '问', createdAt: '2026-08-07T00:00:00.000Z',
      })

      // Read-time normalization is in-memory only: the file is untouched
      // until the next natural write-back.
      const onDisk = JSON.parse(readFileSync(path, 'utf8')) as Session
      expect(onDisk.messages.find((m) => m.id === 'msg-orphan')?.pending).toBe(true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('normalizes multiple orphans and keeps their segments', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-orphan-multi-'))
    try {
      const scratchDir = join(tmp, 'scratch-sessions')
      const store = new SessionStore({ scratchRoot: scratchDir })
      const ref = store.createScratch({})
      const path = join(scratchDir, `${ref.id}.json`)
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      ;(raw['messages'] as unknown[]).push(
        {
          id: 'msg-orphan-1', role: 'assistant', content: 'partial one',
          createdAt: '2026-08-07T00:00:01.000Z', pending: true,
          segments: [{ kind: 'text', text: 'partial one' }],
        },
        {
          id: 'msg-orphan-2', role: 'assistant', content: '',
          createdAt: '2026-08-07T00:00:02.000Z', pending: true,
          segments: [
            { kind: 'thinking', text: '推理到一半' },
            { kind: 'text', text: '半截回答' },
          ],
        },
      )
      writeFileSync(path, JSON.stringify(raw, null, 2), 'utf8')

      const loaded = store.read({ id: ref.id, scope: 'scratch' })!
      const first = loaded.messages.find((m) => m.id === 'msg-orphan-1')!
      const second = loaded.messages.find((m) => m.id === 'msg-orphan-2')!
      for (const orphan of [first, second]) {
        expect(orphan.pending).toBe(false)
        expect(orphan.aborted).toBe(true)
        expect(orphan.recovered).toBe(true)
      }
      // Non-tool segments (incl. thinking) survive the normalization untouched.
      expect(first.segments).toEqual([{ kind: 'text', text: 'partial one' }])
      expect(second.segments).toEqual([
        { kind: 'thinking', text: '推理到一半' },
        { kind: 'text', text: '半截回答' },
      ])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('terminalizes orphan pending and running tool calls', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-orphan-tools-'))
    try {
      const scratchDir = join(tmp, 'scratch-sessions')
      const store = new SessionStore({ scratchRoot: scratchDir })
      const ref = store.createScratch({})
      const path = join(scratchDir, `${ref.id}.json`)
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      ;(raw['messages'] as unknown[]).push({
        id: 'msg-orphan-tools', role: 'assistant', content: '',
        createdAt: '2026-08-07T00:00:01.000Z', pending: true,
        segments: [
          {
            kind: 'toolCall', toolCallId: 'pending-tool', agent: 'planner',
            summary: '等待同意', args: {}, state: 'pending',
          },
          {
            kind: 'toolCall', toolCallId: 'running-tool', agent: 'planner',
            summary: '执行中', args: {}, state: 'running',
            items: [
              { label: '已完成', state: 'done' },
              { label: '执行中', state: 'doing' },
              { label: '未开始', state: 'pending' },
            ],
          },
          {
            kind: 'toolCall', toolCallId: 'done-tool', agent: 'orchestrator',
            summary: '已经完成', args: {}, state: 'done', resultText: 'ok',
          },
        ],
      })
      writeFileSync(path, JSON.stringify(raw, null, 2), 'utf8')

      const loaded = store.read({ id: ref.id, scope: 'scratch' })!
      const segments = loaded.messages.find((m) => m.id === 'msg-orphan-tools')!.segments!
      expect(segments[0]).toMatchObject({
        kind: 'toolCall', state: 'declined',
        resultText: 'ERROR: 上次等待确认时应用已关闭',
      })
      expect(segments[1]).toMatchObject({
        kind: 'toolCall', state: 'done',
        resultText: 'ERROR: 上次执行因应用关闭而中断',
        items: [
          { label: '已完成', state: 'done' },
          { label: '执行中', state: 'failed', detail: '应用关闭，执行中断' },
          { label: '未开始', state: 'failed', detail: '应用关闭，执行中断' },
        ],
      })
      expect(segments[2]).toMatchObject({ state: 'done', resultText: 'ok' })
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('repairs stale tool cards left by the legacy pending-message recovery', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-recovered-orphan-tools-'))
    try {
      const scratchDir = join(tmp, 'scratch-sessions')
      const store = new SessionStore({ scratchRoot: scratchDir })
      const ref = store.createScratch({})
      const path = join(scratchDir, `${ref.id}.json`)
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      ;(raw['messages'] as unknown[]).push({
        id: 'msg-legacy-recovered', role: 'assistant', content: '',
        createdAt: '2026-08-07T00:00:01.000Z',
        pending: false, aborted: true, recovered: true,
        segments: [
          {
            kind: 'toolCall', toolCallId: 'legacy-pending', agent: 'planner',
            summary: '等待同意', args: {}, state: 'pending',
          },
          {
            kind: 'toolCall', toolCallId: 'legacy-running', agent: 'planner',
            summary: '执行中', args: {}, state: 'running',
          },
        ],
      })
      writeFileSync(path, JSON.stringify(raw, null, 2), 'utf8')

      const loaded = store.read({ id: ref.id, scope: 'scratch' })!
      const recovered = loaded.messages.find((m) => m.id === 'msg-legacy-recovered')!
      expect(recovered).toMatchObject({ pending: false, aborted: true, recovered: true })
      expect(recovered.segments).toEqual([
        expect.objectContaining({ state: 'declined', resultText: expect.stringContaining('等待确认') }),
        expect.objectContaining({ state: 'done', resultText: expect.stringContaining('执行因应用关闭而中断') }),
      ])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('a session without orphans loads byte-identical (no recovered fields appear)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-orphan-clean-'))
    try {
      const scratchDir = join(tmp, 'scratch-sessions')
      const store = new SessionStore({ scratchRoot: scratchDir })
      const ref = store.createScratch({})
      store.appendMessages({ id: ref.id, scope: 'scratch', userText: 'q', assistantText: 'a' })
      const path = join(scratchDir, `${ref.id}.json`)
      const onDisk = JSON.parse(readFileSync(path, 'utf8')) as Session

      const loaded = store.read({ id: ref.id, scope: 'scratch' })!
      expect(loaded.messages).toEqual(onDisk.messages)
      expect(loaded.messages.every((m) => m.recovered === undefined)).toBe(true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('the in-memory normalization persists on the next natural write-back', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-orphan-writeback-'))
    try {
      const scratchDir = join(tmp, 'scratch-sessions')
      const store = new SessionStore({ scratchRoot: scratchDir })
      const ref = store.createScratch({})
      const path = join(scratchDir, `${ref.id}.json`)
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      ;(raw['messages'] as unknown[]).push({
        id: 'msg-orphan', role: 'assistant', content: '',
        createdAt: '2026-08-07T00:00:01.000Z', pending: true, segments: [],
      })
      writeFileSync(path, JSON.stringify(raw, null, 2), 'utf8')

      store.appendMessages({ id: ref.id, scope: 'scratch', userText: '下一条', assistantText: '答' })
      const onDisk = JSON.parse(readFileSync(path, 'utf8')) as Session
      const orphan = onDisk.messages.find((m) => m.id === 'msg-orphan')!
      expect(orphan.pending).toBe(false)
      expect(orphan.aborted).toBe(true)
      expect(orphan.recovered).toBe(true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('a pending message begun by THIS process is live, not an orphan', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'muses-orphan-live-'))
    try {
      const scratchDir = join(tmp, 'scratch-sessions')
      const store = new SessionStore({ scratchRoot: scratchDir })
      const ref = store.createScratch({})
      const { assistantMsgId } = store.beginPendingAssistant({
        id: ref.id, scope: 'scratch', userText: 'q',
      })
      const loaded = store.read({ id: ref.id, scope: 'scratch' })!
      const live = loaded.messages.find((m) => m.id === assistantMsgId)!
      expect(live.pending).toBe(true)
      expect(live.aborted).toBeUndefined()
      expect(live.recovered).toBeUndefined()
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
