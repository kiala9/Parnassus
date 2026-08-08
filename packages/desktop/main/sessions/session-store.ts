import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'
import { genId, nowIso } from '@muses/writing-core'
import type {
  ChatMessage,
  ChatMessageMetadata,
  ChatSegment,
  FoundationInterviewV1,
  FoundationRecoveryStateV1,
  Session,
  SessionEvent,
  SessionRef,
  SessionScope,
} from '../../shared/session'
import { defaultPromptKeyFor } from './system-prompts'
import { normalizeFoundationInterview } from './foundation-session-normalize'

const SESSION_ID_PATTERN = /^session-[0-9a-z]+-[0-9a-z]+$/
const RECOVERY_ID_PATTERN = /^[a-f0-9]{64}$/
const FOUNDATION_RECOVERY_MESSAGE =
  'Foundation 立项状态校验失败；原始状态已隔离，Scratch 对话仍可读取。'

interface FoundationRecoveryEnvelopeV1 {
  readonly version: 1
  readonly recoveryId?: string
  readonly quarantinedAt: string
  readonly sourceSessionPath: string
  readonly foundationInterview: unknown
}

interface VerifiedFoundationRecovery {
  readonly state: FoundationRecoveryStateV1
  readonly foundationInterview: FoundationInterviewV1
}

interface VerifiedFoundationRecoveryEnvelope {
  readonly state: FoundationRecoveryStateV1
  readonly foundationInterview: unknown
}

function assertValidSessionId(id: string): void {
  if (typeof id !== 'string' || !SESSION_ID_PATTERN.test(id)) {
    throw new Error(`Invalid session id: ${JSON.stringify(id)}`)
  }
}

export interface SessionStoreOptions {
  /** Directory holding scratch sessions, e.g. ~/.parnassus/scratch-sessions */
  scratchRoot: string
}

type ReadLocation =
  | { id: string; scope: 'scratch' }
  | { id: string; scope: 'book'; bookRoot: string }

type AppendInput = {
  id: string
  userText: string
  assistantText: string
  userMetadata?: ChatMessageMetadata
  assistantMetadata?: ChatMessageMetadata
  assistantTokens?: { prompt: number; completion: number }
  llmCallDetail?: SessionEvent['detail']
} & ({ scope: 'scratch' } | { scope: 'book'; bookRoot: string })

type DropMessagesAfterInput = {
  id: string
  messageId: string
  inclusive: boolean
} & ({ scope: 'scratch' } | { scope: 'book'; bookRoot: string })

type UpdateMessageContentInput = {
  id: string
  messageId: string
  newContent: string
  metadata?: ChatMessageMetadata
} & ({ scope: 'scratch' } | { scope: 'book'; bookRoot: string })

// P5-6 residual: /clear slash command.
type ClearMessagesInput = {
  id: string
} & ({ scope: 'scratch' } | { scope: 'book'; bookRoot: string })

type AppendAssistantOnlyInput = {
  id: string
  assistantText: string
  assistantMetadata?: ChatMessageMetadata
  assistantTokens?: { prompt: number; completion: number }
  llmCallDetail?: SessionEvent['detail']
  versionGroupId?: string
  versionIndex?: number
} & ({ scope: 'scratch' } | { scope: 'book'; bookRoot: string })

type SetActiveVersionInput = {
  id: string
  versionGroupId: string
  versionIndex: number
} & ({ scope: 'scratch' } | { scope: 'book'; bookRoot: string })

type TagMessageGroupInput = {
  id: string
  messageId: string
  versionGroupId: string
  versionIndex: number
} & ({ scope: 'scratch' } | { scope: 'book'; bookRoot: string })

const TITLE_MAX_LEN = 24
const DEFAULT_TITLE = 'untitled'

export class SessionStore {
  private readonly scratchRoot: string
  /**
   * Ship 3: ids of assistant pending placeholders begun by THIS process and
   * not yet finalized. A `pending: true` message on disk whose id is absent
   * here is a crash/kill orphan — the in-memory stream died with the last
   * process — and readFile normalizes it in memory. Ids present here are
   * live mid-stream turns (patched via patchPendingAssistantSegments) and
   * must load untouched.
   */
  private readonly livePendingAssistantIds = new Set<string>()

  constructor(opts: SessionStoreOptions) {
    this.scratchRoot = opts.scratchRoot
  }

  // ─── Create ───────────────────────────────────────────────────────────────

  createScratch(input: { title?: string }): SessionRef {
    const session = this.buildEmpty({
      title: input.title ?? DEFAULT_TITLE,
      bookId: null,
      scope: 'scratch',
    })
    this.writeFile(this.scratchPath(session.id), session)
    return this.toRef(session)
  }

  createInBook(input: {
    bookRoot: string
    bookId: string
    title?: string
  }): SessionRef {
    const session = this.buildEmpty({
      title: input.title ?? DEFAULT_TITLE,
      bookId: input.bookId,
      scope: 'book',
    })
    this.writeFile(this.bookPath(input.bookRoot, session.id), session)
    return this.toRef(session)
  }

  // ─── List ─────────────────────────────────────────────────────────────────

  listScratch(): SessionRef[] {
    return this.listDir(this.scratchRoot).sort(byUpdatedAtDesc)
  }

  listByBook(input: { bookRoot: string; bookId: string }): SessionRef[] {
    return this.listDir(this.bookSessionsDir(input.bookRoot))
      .filter((r) => r.bookId === input.bookId)
      .sort(byUpdatedAtDesc)
  }

  // ─── Read ─────────────────────────────────────────────────────────────────

  read(loc: ReadLocation): Session | null {
    assertValidSessionId(loc.id)
    const path =
      loc.scope === 'scratch'
        ? this.scratchPath(loc.id)
        : this.bookPath(loc.bookRoot, loc.id)
    return this.readFile(path)
  }

  // ─── Mutate ───────────────────────────────────────────────────────────────

  appendMessages(input: AppendInput): {
    userMsg: ChatMessage
    assistantMsg: ChatMessage
  } {
    const userMsg: ChatMessage = {
      id: genId('msg'),
      role: 'user',
      content: input.userText,
      createdAt: nowIso(),
      ...(input.userMetadata ? { metadata: { ...input.userMetadata } } : {}),
    }
    const assistantMsg: ChatMessage = {
      id: genId('msg'),
      role: 'assistant',
      content: input.assistantText,
      createdAt: nowIso(),
      ...(input.assistantTokens ? { tokens: input.assistantTokens } : {}),
      ...(input.assistantMetadata ? { metadata: { ...input.assistantMetadata } } : {}),
    }
    this.mutateSession(
      input.id,
      input.scope,
      input.scope === 'book' ? input.bookRoot : undefined,
      (session) => {
        session.messages.push(userMsg, assistantMsg)
        session.events.push(
          {
            id: genId('evt'),
            type: 'user-message',
            at: userMsg.createdAt,
            refMessageId: userMsg.id,
          },
          {
            id: genId('evt'),
            type: 'assistant-message',
            at: assistantMsg.createdAt,
            refMessageId: assistantMsg.id,
          },
          {
            id: genId('evt'),
            type: 'llm-call',
            at: assistantMsg.createdAt,
            refMessageId: assistantMsg.id,
            ...(input.llmCallDetail ? { detail: input.llmCallDetail } : {}),
          },
        )
        if (session.title === DEFAULT_TITLE && session.messages.filter((m) => m.role === 'user').length === 1) {
          session.title = deriveTitle(userMsg.content)
          // Ship 1: the placeholder is machine-made — the one-shot auto-title
          // call may overwrite it (until rename / setAutoTitle locks it).
          session.titleAuto = true
        }
        session.updatedAt = nowIso()
      },
    )
    return { userMsg, assistantMsg }
  }

  beginPendingAssistant(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
    userText: string
    userMetadata?: ChatMessageMetadata
    assistantId?: string
  }): { userMsgId: string; assistantMsgId: string; assistantCreatedAt: string } {
    const now = new Date().toISOString()
    const userMsg: ChatMessage = {
      id: genId('msg'),
      role: 'user',
      content: input.userText,
      createdAt: now,
      ...(input.userMetadata ? { metadata: input.userMetadata } : {}),
    }
    const assistantMsg: ChatMessage = {
      id: input.assistantId ?? genId('msg'),
      role: 'assistant',
      content: '',
      createdAt: now,
      segments: [],
      pending: true,
    }
    this.mutateSession(input.id, input.scope, input.bookRoot, (session) => {
      session.messages.push(userMsg, assistantMsg)
      session.events.push(
        {
          id: genId('evt'),
          type: 'user-message',
          at: userMsg.createdAt,
          refMessageId: userMsg.id,
        },
        {
          id: genId('evt'),
          type: 'assistant-message',
          at: assistantMsg.createdAt,
          refMessageId: assistantMsg.id,
        },
      )
      // Parity with appendMessages: derive title from the first user message.
      if (session.title === DEFAULT_TITLE && session.messages.filter((m) => m.role === 'user').length === 1) {
        session.title = deriveTitle(userMsg.content)
        // Ship 1 parity: flag the placeholder as machine-overwritable.
        session.titleAuto = true
      }
      session.updatedAt = now
    })
    this.livePendingAssistantIds.add(assistantMsg.id)
    return {
      userMsgId: userMsg.id,
      assistantMsgId: assistantMsg.id,
      assistantCreatedAt: assistantMsg.createdAt,
    }
  }

  beginPendingAssistantOnly(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
    assistantId?: string
    versionGroupId?: string
    versionIndex?: number
  }): { assistantMsgId: string; assistantCreatedAt: string } {
    const now = new Date().toISOString()
    const assistantMsg: ChatMessage = {
      id: input.assistantId ?? genId('msg'),
      role: 'assistant',
      content: '',
      createdAt: now,
      segments: [],
      pending: true,
      ...(input.versionGroupId !== undefined ? { versionGroupId: input.versionGroupId } : {}),
      ...(input.versionIndex !== undefined ? { versionIndex: input.versionIndex } : {}),
    }
    this.mutateSession(input.id, input.scope, input.bookRoot, (session) => {
      session.messages.push(assistantMsg)
      session.events.push({
        id: genId('evt'),
        type: 'assistant-message',
        at: assistantMsg.createdAt,
        refMessageId: assistantMsg.id,
      })
      session.updatedAt = now
    })
    this.livePendingAssistantIds.add(assistantMsg.id)
    return {
      assistantMsgId: assistantMsg.id,
      assistantCreatedAt: assistantMsg.createdAt,
    }
  }

  /**
   * Durable mid-flight segments on a still-pending assistant (Oracle consent
   * pending toolCall survives session JSON reopen without reverse-parse).
   */
  patchPendingAssistantSegments(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
    assistantMsgId: string
    segments: ChatSegment[]
  }): void {
    this.mutateSession(input.id, input.scope, input.bookRoot, (session) => {
      const idx = session.messages.findIndex((m) => m.id === input.assistantMsgId)
      if (idx < 0) throw new Error(`patchPendingAssistantSegments: msg ${input.assistantMsgId} not found`)
      const existing = session.messages[idx]!
      session.messages[idx] = {
        ...existing,
        segments: input.segments,
        pending: true,
      }
      session.updatedAt = new Date().toISOString()
    })
  }

  patchAssistantSegments(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
    assistantMsgId: string
    segments: ChatSegment[]
  }): void {
    this.mutateSession(input.id, input.scope, input.bookRoot, (session) => {
      const idx = session.messages.findIndex((m) => m.id === input.assistantMsgId)
      if (idx < 0) throw new Error(`patchAssistantSegments: msg ${input.assistantMsgId} not found`)
      const existing = session.messages[idx]!
      session.messages[idx] = {
        ...existing,
        segments: input.segments,
        content: input.segments
          .filter((segment) => segment.kind === 'text')
          .map((segment) => segment.text)
          .join(''),
      }
      session.updatedAt = new Date().toISOString()
    })
  }

  setFoundationInterview(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
    interview: FoundationInterviewV1 | undefined
  }): void {
    this.mutateSession(input.id, input.scope, input.bookRoot, (session) => {
      if (input.interview) session.foundationInterview = input.interview
      else delete session.foundationInterview
      delete session.foundationRecovery
      delete session.foundationRecoveryError
      session.updatedAt = new Date().toISOString()
    })
  }

  /**
   * Restore only the quarantined Foundation subtree. The current transcript,
   * title, events, and active message versions remain authoritative.
   */
  recoverFoundation(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
    recoveryId: string
  }): Session {
    assertValidSessionId(input.id)
    if (!RECOVERY_ID_PATTERN.test(input.recoveryId)) {
      throw new Error('Foundation recovery identity is invalid')
    }
    const loc = this.locFrom(input)
    const current = this.requireRead(loc)
    if (current.foundationInterview && !current.foundationRecovery) return current
    if (
      current.foundationRecovery?.backupStatus !== 'verified'
      || current.foundationRecovery.recoveryId !== input.recoveryId
    ) {
      throw new Error('Foundation recovery state has changed; reopen the session and try again')
    }
    const recovered = this.findVerifiedRecovery(this.pathFor(loc), input.recoveryId)
    if (!recovered) {
      throw new Error('Foundation recovery backup is missing or failed integrity validation')
    }
    const restored: Session = {
      ...current,
      foundationInterview: recovered.foundationInterview,
      updatedAt: nowIso(),
    }
    delete restored.foundationRecovery
    delete restored.foundationRecoveryError
    this.writeFile(this.pathFor(loc), restored)
    return this.requireRead(loc)
  }

  /**
   * Explicitly abandon a quarantined checkpoint before starting a new Grill.
   * Immutable recovery files are retained for forensic/manual recovery.
   */
  clearFoundationRecovery(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
    expectedRecoveryId?: string
  }): Session {
    assertValidSessionId(input.id)
    const loc = this.locFrom(input)
    const current = this.requireRead(loc)
    if (!current.foundationRecovery && !current.foundationRecoveryError) {
      throw new Error('No Foundation recovery is pending for this session')
    }
    if (
      input.expectedRecoveryId !== undefined
      && current.foundationRecovery?.recoveryId !== input.expectedRecoveryId
    ) {
      throw new Error('Foundation recovery state has changed; reopen the session and try again')
    }
    delete current.foundationInterview
    delete current.foundationRecovery
    delete current.foundationRecoveryError
    current.updatedAt = nowIso()
    // Deliberately bypass writeBack: an unavailable backup makes ordinary
    // mutations read-only, but this user-confirmed recovery operation is the
    // one safe way to replace that state.
    this.writeFile(this.pathFor(loc), current)
    return current
  }

  finalizePendingAssistant(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
    assistantMsgId: string
    segments: ChatSegment[]
    tokens?: { prompt: number; completion: number }
    cost?: number
    llmCallDetail?: SessionEvent['detail']
    assistantMetadata?: ChatMessageMetadata
    outcome:
      | { kind: 'ok'; finish?: ChatMessage['finish'] }
      | { kind: 'aborted' }
      | { kind: 'error'; message: string }
  }): void {
    const content = input.segments.filter((s) => s.kind === 'text').map((s) => s.text).join('')
    this.mutateSession(input.id, input.scope, input.bookRoot, (session) => {
      const idx = session.messages.findIndex((m) => m.id === input.assistantMsgId)
      if (idx < 0) throw new Error(`finalizePendingAssistant: msg ${input.assistantMsgId} not found`)
      const existing = session.messages[idx]!
      const merged: ChatMessage = {
        ...existing,
        content,
        segments: input.segments,
        pending: false,
        ...(input.tokens ? { tokens: input.tokens } : {}),
        ...(input.cost !== undefined ? { cost: input.cost } : {}),
        ...(input.assistantMetadata
          ? { metadata: { ...(existing.metadata ?? {}), ...input.assistantMetadata } }
          : {}),
        ...(input.outcome.kind === 'aborted' ? { aborted: true } : {}),
        ...(input.outcome.kind === 'error' ? { error: input.outcome.message } : {}),
        // Ship 3: a not-fully-ok completion (degraded/length) stamps finish;
        // a plain ok turn writes nothing.
        ...(input.outcome.kind === 'ok' && input.outcome.finish !== undefined
          ? { finish: input.outcome.finish }
          : {}),
      }
      session.messages[idx] = merged
      session.updatedAt = new Date().toISOString()
      if (input.llmCallDetail) {
        session.events = session.events ?? []
        session.events.push({
          id: genId('evt'),
          type: 'llm-call',
          at: session.updatedAt,
          refMessageId: input.assistantMsgId,
          detail: input.llmCallDetail,
        })
      }
      // P5-3 T4 follow-up: only successful finalize is worth navigating to via
      // version chips. Aborted/error retries leave activeVersionByGroup unchanged
      // so the prior version stays active (matches appendAssistantOnly semantics).
      if (
        input.outcome.kind === 'ok' &&
        merged.versionGroupId !== undefined &&
        merged.versionIndex !== undefined
      ) {
        session.activeVersionByGroup = session.activeVersionByGroup ?? {}
        session.activeVersionByGroup[merged.versionGroupId] = merged.versionIndex
      }
    })
    // Ship 3: the turn is over — only NOW does the placeholder stop counting
    // as a live stream. Deleting before the mutate would let the mutate-time
    // re-read normalize this very message as a crash orphan.
    this.livePendingAssistantIds.delete(input.assistantMsgId)
  }

  /**
   * P5-6 residual `/clear` slash command: truncate messages array on
   * the session and reset any dangling activeVersionByGroup entries
   * (all referent messages just got deleted). Events / title /
   * createdAt / pinned / systemPromptKey preserved — only the
   * conversation history goes blank. Bumps updatedAt so the sidebar
   * tab re-sorts. Throws if session not found (caller's bug).
   */
  clearMessages(input: ClearMessagesInput): SessionRef {
    assertValidSessionId(input.id)
    const loc = this.locFrom(input)
    const session = this.requireRead(loc)
    session.messages = []
    session.activeVersionByGroup = {}
    session.updatedAt = nowIso()
    this.writeBack(loc, session)
    return this.toRef(session)
  }

  dropMessagesAfter(input: DropMessagesAfterInput): void {
    assertValidSessionId(input.id)
    const loc = this.locFrom(input)
    const session = this.requireRead(loc)
    const idx = session.messages.findIndex((m) => m.id === input.messageId)
    if (idx < 0) throw new Error(`Message not found: ${input.messageId}`)

    const keepUpTo = input.inclusive ? idx : idx + 1
    const droppedIds = new Set(session.messages.slice(keepUpTo).map((m) => m.id))
    session.messages = session.messages.slice(0, keepUpTo)
    if (session.activeVersionByGroup) {
      const remainingGroupIds = new Set(
        session.messages
          .map((m) => m.versionGroupId)
          .filter((groupId): groupId is string => !!groupId),
      )
      for (const groupId of Object.keys(session.activeVersionByGroup)) {
        if (!remainingGroupIds.has(groupId)) {
          delete session.activeVersionByGroup[groupId]
        }
      }
    }
    session.events = session.events.filter(
      (e) => !e.refMessageId || !droppedIds.has(e.refMessageId),
    )
    session.updatedAt = nowIso()
    this.writeBack(loc, session)
  }

  updateMessageContent(input: UpdateMessageContentInput): void {
    assertValidSessionId(input.id)
    const loc = this.locFrom(input)
    const session = this.requireRead(loc)
    const target = session.messages.find((m) => m.id === input.messageId)
    if (!target) throw new Error(`Message not found: ${input.messageId}`)

    target.content = input.newContent
    if (input.metadata !== undefined) {
      target.metadata = { ...input.metadata }
    }
    session.updatedAt = nowIso()
    this.writeBack(loc, session)
  }

  appendAssistantOnly(input: AppendAssistantOnlyInput): ChatMessage {
    const createdAt = nowIso()
    const assistantMsg: ChatMessage = {
      id: genId('msg'),
      role: 'assistant',
      content: input.assistantText,
      createdAt,
      ...(input.assistantTokens
        ? { tokens: { ...input.assistantTokens } }
        : {}),
      ...(input.assistantMetadata ? { metadata: { ...input.assistantMetadata } } : {}),
      ...(input.versionGroupId !== undefined
        ? {
            versionGroupId: input.versionGroupId,
            versionIndex: input.versionIndex,
          }
        : {}),
    }

    this.mutateSession(
      input.id,
      input.scope,
      input.scope === 'book' ? input.bookRoot : undefined,
      (session) => {
        if (input.versionGroupId !== undefined) {
          if (input.versionIndex === undefined) {
            throw new Error('versionIndex is required when versionGroupId is provided')
          }
          session.activeVersionByGroup ??= {}
          session.activeVersionByGroup[input.versionGroupId] = input.versionIndex
        }

        session.messages.push(assistantMsg)
        session.events.push(
          {
            id: genId('evt'),
            type: 'assistant-message',
            at: createdAt,
            refMessageId: assistantMsg.id,
          },
          {
            id: genId('evt'),
            type: 'llm-call',
            at: createdAt,
            refMessageId: assistantMsg.id,
            ...(input.llmCallDetail
              ? { detail: { ...input.llmCallDetail } }
              : {}),
          },
        )
        session.updatedAt = nowIso()
      },
    )
    return assistantMsg
  }

  setActiveVersion(input: SetActiveVersionInput): void {
    assertValidSessionId(input.id)
    const loc = this.locFrom(input)
    const session = this.requireRead(loc)
    const exists = session.messages.some(
      (m) =>
        m.versionGroupId === input.versionGroupId &&
        m.versionIndex === input.versionIndex,
    )
    if (!exists) {
      throw new Error(
        `No message in group ${input.versionGroupId} with index ${input.versionIndex}`,
      )
    }

    session.activeVersionByGroup ??= {}
    session.activeVersionByGroup[input.versionGroupId] = input.versionIndex
    session.updatedAt = nowIso()
    this.writeBack(loc, session)
  }

  tagMessageGroup(input: TagMessageGroupInput): ChatMessage {
    assertValidSessionId(input.id)
    const loc = this.locFrom(input)
    const session = this.requireRead(loc)
    const target = session.messages.find((m) => m.id === input.messageId)
    if (!target) throw new Error(`Message not found: ${input.messageId}`)
    if (target.role !== 'assistant') {
      throw new Error('Can only tag assistant messages with version groups')
    }

    target.versionGroupId = input.versionGroupId
    target.versionIndex = input.versionIndex
    session.activeVersionByGroup ??= {}
    session.activeVersionByGroup[input.versionGroupId] = input.versionIndex
    session.updatedAt = nowIso()
    this.writeBack(loc, session)
    return target
  }

  rename(input: { id: string; scope: SessionScope; title: string; bookRoot?: string }): SessionRef {
    assertValidSessionId(input.id)
    const session = this.requireRead(this.locFrom(input))
    session.title = input.title
    // Ship 1: a manual rename locks the title forever — the machine must
    // never overwrite it (makes today's implicit precedence explicit).
    session.titleAuto = false
    session.updatedAt = nowIso()
    this.writeBack(this.locFrom(input), session)
    return this.toRef(session)
  }

  /**
   * Ship 1 (auto title): replace the machine placeholder with the generated
   * title. Refuses (returns null) unless titleAuto === true — a manual
   * rename or a legacy session (field absent) is never overwritten. On
   * success the title locks (titleAuto = false): the one-shot is spent and
   * the machine never touches the title again.
   */
  setAutoTitle(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
    title: string
  }): SessionRef | null {
    assertValidSessionId(input.id)
    const loc = this.locFrom(input)
    const session = this.requireRead(loc)
    if (session.titleAuto !== true) return null
    const title = sanitizeAutoTitle(input.title)
    if (!title) return null
    session.title = title
    session.titleAuto = false
    session.updatedAt = nowIso()
    this.writeBack(loc, session)
    return this.toRef(session)
  }

  togglePin(input: { id: string; scope: SessionScope; bookRoot?: string }): SessionRef {
    assertValidSessionId(input.id)
    const session = this.requireRead(this.locFrom(input))
    session.pinned = !session.pinned
    session.updatedAt = nowIso()
    this.writeBack(this.locFrom(input), session)
    return this.toRef(session)
  }

  delete(input: { id: string; scope: SessionScope; bookRoot?: string }): void {
    assertValidSessionId(input.id)
    const path = this.pathFor(this.locFrom(input))
    if (existsSync(path)) unlinkSync(path)
  }

  moveScratchToBook(input: { id: string; bookRoot: string; bookId: string }): void {
    assertValidSessionId(input.id)
    const src = this.scratchPath(input.id)
    const dst = this.bookPath(input.bookRoot, input.id)
    const session = this.readFile(src)
    if (!session) throw new Error(`Cannot adopt missing scratch session ${input.id}`)
    if (session.foundationRecovery || session.foundationRecoveryError) {
      throw new Error('Cannot adopt a session while Foundation recovery is pending')
    }
    session.bookId = input.bookId
    session.scope = 'book'
    session.systemPromptKey = defaultPromptKeyFor('book')
    session.updatedAt = nowIso()
    mkdirSync(dirname(dst), { recursive: true })
    this.writeFile(dst, session)
    unlinkSync(src)
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private buildEmpty(input: {
    title: string
    bookId: string | null
    scope: SessionScope
  }): Session {
    const now = nowIso()
    return {
      id: genId('session'),
      title: input.title,
      bookId: input.bookId,
      scope: input.scope,
      systemPromptKey: defaultPromptKeyFor(input.scope),
      createdAt: now,
      updatedAt: now,
      messages: [],
      events: [],
    }
  }

  private toRef(session: Session): SessionRef {
    return {
      id: session.id,
      title: session.title,
      scope: session.scope,
      bookId: session.bookId,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
      ...(session.pinned !== undefined ? { pinned: session.pinned } : {}),
    }
  }

  private scratchPath(id: string): string {
    return join(this.scratchRoot, `${id}.json`)
  }

  private bookSessionsDir(bookRoot: string): string {
    return join(bookRoot, '.swarm', 'sessions')
  }

  private bookPath(bookRoot: string, id: string): string {
    return join(this.bookSessionsDir(bookRoot), `${id}.json`)
  }

  private locFrom(input: {
    id: string
    scope: SessionScope
    bookRoot?: string
  }): ReadLocation {
    if (input.scope === 'scratch') return { id: input.id, scope: 'scratch' }
    if (!input.bookRoot) throw new Error('bookRoot required for book-scope op')
    return { id: input.id, scope: 'book', bookRoot: input.bookRoot }
  }

  private pathFor(loc: ReadLocation): string {
    return loc.scope === 'scratch'
      ? this.scratchPath(loc.id)
      : this.bookPath(loc.bookRoot, loc.id)
  }

  private requireRead(loc: ReadLocation): Session {
    const session = this.readFile(this.pathFor(loc))
    if (!session) throw new Error(`Session not found at ${this.pathFor(loc)}`)
    return session
  }

  private mutateSession(
    id: string,
    scope: SessionScope,
    bookRoot: string | undefined,
    mutate: (session: Session) => void,
  ): void {
    assertValidSessionId(id)
    const loc =
      bookRoot !== undefined
        ? this.locFrom({ id, scope, bookRoot })
        : this.locFrom({ id, scope })
    const session = this.requireRead(loc)
    mutate(session)
    this.writeBack(loc, session)
  }

  private writeBack(loc: ReadLocation, session: Session): void {
    if (session.foundationRecovery?.backupStatus === 'unavailable') {
      throw new Error(
        'Foundation recovery backup is unavailable; recover or explicitly restart Foundation before editing this session',
      )
    }
    this.writeFile(this.pathFor(loc), session)
  }

  private readFile(path: string): Session | null {
    if (!existsSync(path)) return null
    try {
      const raw = readFileSync(path, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
      const candidate = parsed as Record<string, unknown>
      if (
        typeof candidate['id'] !== 'string'
        || typeof candidate['title'] !== 'string'
        || (candidate['scope'] !== 'scratch' && candidate['scope'] !== 'book')
        || (candidate['bookId'] !== null && typeof candidate['bookId'] !== 'string')
        || typeof candidate['systemPromptKey'] !== 'string'
        || typeof candidate['createdAt'] !== 'string'
        || typeof candidate['updatedAt'] !== 'string'
        || !Array.isArray(candidate['messages'])
        || !Array.isArray(candidate['events'])
      ) return null
      const foundationInterview = normalizeFoundationInterview(candidate['foundationInterview'])
      if (candidate['foundationInterview'] !== undefined && foundationInterview === undefined) {
        const recovery = this.quarantineInvalidFoundation(path, candidate['foundationInterview'])
        const {
          foundationInterview: _invalidFoundation,
          foundationRecovery: _oldRecovery,
          ...recoverable
        } = candidate as unknown as Session
        void _invalidFoundation
        void _oldRecovery
        const sanitized: Session = {
          ...recoverable,
          foundationRecovery: recovery ?? this.unavailableRecoveryState(),
          foundationRecoveryError: FOUNDATION_RECOVERY_MESSAGE,
        }
        // Never replace the only raw Foundation copy unless the immutable
        // recovery envelope has been written and verified first.
        if (recovery?.backupStatus === 'verified') {
          try {
            this.writeFile(path, sanitized)
          } catch {
            // The immutable backup is already verified. Keep the transcript
            // readable even if the primary file cannot be sanitized yet.
          }
        }
        return this.normalizeOrphanPendingMessages(sanitized)
      }
      if (foundationInterview) {
        const restored = {
          ...(candidate as unknown as Session),
          foundationInterview,
        }
        delete restored.foundationRecovery
        delete restored.foundationRecoveryError
        return this.normalizeOrphanPendingMessages(restored)
      }
      if (candidate['foundationRecovery'] !== undefined || candidate['foundationRecoveryError'] !== undefined) {
        const declared = this.normalizeRecoveryState(candidate['foundationRecovery'])
        const envelope = this.findRecoveryEnvelope(
          path,
          declared?.backupStatus === 'verified' ? declared.recoveryId : undefined,
        ) ?? this.findRecoveryEnvelope(path)
        const sanitized: Session = {
          ...(candidate as unknown as Session),
          foundationRecovery: envelope?.state ?? this.unavailableRecoveryState(
            declared?.quarantinedAt,
          ),
          foundationRecoveryError: FOUNDATION_RECOVERY_MESSAGE,
        }
        // Legacy sanitized sessions did not persist a path-free recovery
        // identity. Upgrade them in place so subsequent chat writes preserve
        // the quarantine state instead of erasing the last recovery handle.
        try {
          this.writeFile(path, sanitized)
        } catch {
          // Recovery remains visible in memory; a read-only filesystem should
          // not make the entire Scratch session disappear.
        }
        return this.normalizeOrphanPendingMessages(sanitized)
      }
      return this.normalizeOrphanPendingMessages({
        ...(candidate as unknown as Session),
      })
    } catch {
      return null
    }
  }

  /**
   * Ship 3: orphan pending recovery. A message still `pending: true` whose
   * begin did not happen in THIS process (see livePendingAssistantIds) is a
   * crash/kill leftover — the in-memory stream died with the last process,
   * so no finalize will ever land on it. Normalize it in memory at read
   * time (`pending: false, aborted: true, recovered: true`). Any nested tool
   * card that was still awaiting consent or running is terminalized too. This
   * scan also repairs sessions already normalized by the legacy recovery path
   * (`pending:false, recovered:true`) while their nested cards were left live,
   * so a recovered transcript cannot keep buttons/spinners for work whose
   * process no longer exists. The repair
   * rides the next natural write-back, so the file itself is never rewritten
   * here. Sessions without orphans are returned as the same object — no new
   * fields appear on normal messages.
   */
  private normalizeOrphanPendingMessages(session: Session): Session {
    let touched = false
    const messages = session.messages.map((msg) => {
      if (msg.pending === true && this.livePendingAssistantIds.has(msg.id)) return msg
      let segmentsTouched = false
      const segments = msg.segments?.map((segment): ChatSegment => {
        if (segment.kind !== 'toolCall') return segment
        if (segment.state === 'pending') {
          segmentsTouched = true
          return {
            ...segment,
            state: 'declined',
            resultText: 'ERROR: 上次等待确认时应用已关闭',
          }
        }
        if (segment.state === 'running') {
          segmentsTouched = true
          return {
            ...segment,
            state: 'done',
            resultText: 'ERROR: 上次执行因应用关闭而中断',
            ...(segment.items
              ? {
                  items: segment.items.map((item) =>
                    item.state === 'pending' || item.state === 'doing'
                      ? {
                          ...item,
                          state: 'failed' as const,
                          detail: item.detail ?? '应用关闭，执行中断',
                        }
                      : item),
                }
              : {}),
          }
        }
        return segment
      })
      const orphanPending = msg.pending === true
      if (!orphanPending && !segmentsTouched) return msg
      touched = true
      return {
        ...msg,
        ...(segmentsTouched && segments ? { segments } : {}),
        ...(orphanPending
          ? {
              pending: false,
              aborted: true,
              recovered: true as const,
            }
          : {}),
      }
    })
    if (!touched) return session
    return { ...session, messages }
  }

  private writeFile(path: string, session: Session): void {
    this.writeJsonAtomic(path, session)
  }

  private writeJsonAtomic(path: string, value: unknown): void {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
    renameSync(tmp, path)
  }

  private unavailableRecoveryState(quarantinedAt = nowIso()): FoundationRecoveryStateV1 {
    return {
      version: 1,
      reason: 'validation_failed',
      quarantinedAt,
      backupStatus: 'unavailable',
    }
  }

  private normalizeRecoveryState(value: unknown): FoundationRecoveryStateV1 | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
    const state = value as Record<string, unknown>
    if (
      state['version'] !== 1
      || state['reason'] !== 'validation_failed'
      || typeof state['quarantinedAt'] !== 'string'
      || (state['backupStatus'] !== 'verified' && state['backupStatus'] !== 'unavailable')
    ) return undefined
    if (state['backupStatus'] === 'verified') {
      if (typeof state['recoveryId'] !== 'string' || !RECOVERY_ID_PATTERN.test(state['recoveryId'])) {
        return undefined
      }
      return {
        version: 1,
        reason: 'validation_failed',
        quarantinedAt: state['quarantinedAt'],
        backupStatus: 'verified',
        recoveryId: state['recoveryId'],
      }
    }
    return {
      version: 1,
      reason: 'validation_failed',
      quarantinedAt: state['quarantinedAt'],
      backupStatus: 'unavailable',
    }
  }

  private quarantineInvalidFoundation(
    path: string,
    foundationInterview: unknown,
  ): FoundationRecoveryStateV1 | undefined {
    try {
      const serialized = JSON.stringify(foundationInterview, null, 2)
      if (typeof serialized !== 'string') return undefined
      const digest = createHash('sha256').update(serialized).digest('hex')
      const alreadyPreserved = this.findRecoveryEnvelope(path, digest)
      if (alreadyPreserved) return alreadyPreserved.state
      const recoveryDir = join(dirname(path), '.foundation-recovery')
      let recoveryPath = join(
        recoveryDir,
        `${basename(path, '.json')}-${digest}.json`,
      )
      const existing = existsSync(recoveryPath)
        ? this.readVerifiedRecoveryEnvelope(recoveryPath, path)
        : undefined
      if (existing?.state.recoveryId === digest) return existing.state
      if (existsSync(recoveryPath)) {
        recoveryPath = join(
          recoveryDir,
          `${basename(path, '.json')}-${digest}-${Date.now()}.json`,
        )
      }
      const quarantinedAt = nowIso()
      const envelope: FoundationRecoveryEnvelopeV1 = {
        version: 1,
        recoveryId: digest,
        quarantinedAt,
        sourceSessionPath: path,
        foundationInterview,
      }
      this.writeJsonAtomic(recoveryPath, envelope)
      return this.readVerifiedRecoveryEnvelope(recoveryPath, path)?.state
    } catch {
      return undefined
    }
  }

  private findVerifiedRecovery(path: string, recoveryId: string): VerifiedFoundationRecovery | undefined {
    const envelope = this.findRecoveryEnvelope(path, recoveryId)
    if (!envelope) return undefined
    const foundationInterview = normalizeFoundationInterview(envelope.foundationInterview)
    return foundationInterview
      ? { state: envelope.state, foundationInterview }
      : undefined
  }

  private findRecoveryEnvelope(
    path: string,
    recoveryId?: string,
  ): VerifiedFoundationRecoveryEnvelope | undefined {
    const recoveryDir = join(dirname(path), '.foundation-recovery')
    if (!existsSync(recoveryDir)) return undefined
    const prefix = `${basename(path, '.json')}-`
    try {
      const candidates = readdirSync(recoveryDir)
        .filter((name) => name.startsWith(prefix) && name.endsWith('.json'))
        .flatMap((name) => {
          const candidate = this.readVerifiedRecoveryEnvelope(join(recoveryDir, name), path)
          if (!candidate || (recoveryId && candidate.state.recoveryId !== recoveryId)) return []
          return [candidate]
        })
        .sort((left, right) => right.state.quarantinedAt.localeCompare(left.state.quarantinedAt))
      return candidates[0]
    } catch {
      return undefined
    }
  }

  private readVerifiedRecoveryEnvelope(
    recoveryPath: string,
    sourcePath: string,
  ): VerifiedFoundationRecoveryEnvelope | undefined {
    try {
      const parsed: unknown = JSON.parse(readFileSync(recoveryPath, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
      const envelope = parsed as Record<string, unknown>
      if (
        envelope['version'] !== 1
        || typeof envelope['quarantinedAt'] !== 'string'
        || typeof envelope['sourceSessionPath'] !== 'string'
        || !this.samePath(envelope['sourceSessionPath'], sourcePath)
        || !Object.prototype.hasOwnProperty.call(envelope, 'foundationInterview')
      ) return undefined
      const serialized = JSON.stringify(envelope['foundationInterview'], null, 2)
      if (typeof serialized !== 'string') return undefined
      const digest = createHash('sha256').update(serialized).digest('hex')
      if (envelope['recoveryId'] !== undefined && envelope['recoveryId'] !== digest) return undefined
      const sourceStem = basename(sourcePath, '.json')
      const recoveryStem = basename(recoveryPath, '.json')
      const legacyStem = `${sourceStem}-${digest.slice(0, 20)}`
      const currentStem = `${sourceStem}-${digest}`
      if (
        recoveryStem !== legacyStem
        && recoveryStem !== currentStem
        && !recoveryStem.startsWith(`${currentStem}-`)
      ) return undefined
      return {
        state: {
          version: 1,
          reason: 'validation_failed',
          quarantinedAt: envelope['quarantinedAt'],
          backupStatus: 'verified',
          recoveryId: digest,
        },
        foundationInterview: envelope['foundationInterview'],
      }
    } catch {
      return undefined
    }
  }

  private samePath(left: string, right: string): boolean {
    const normalize = (value: string) => {
      const absolute = resolve(value)
      return process.platform === 'win32' ? absolute.toLowerCase() : absolute
    }
    return normalize(left) === normalize(right)
  }

  private listDir(dir: string): SessionRef[] {
    if (!existsSync(dir)) return []
    const entries = readdirSync(dir).filter((n) => n.endsWith('.json'))
    const refs: SessionRef[] = []
    for (const name of entries) {
      const session = this.readFile(join(dir, name))
      if (session) refs.push(this.toRef(session))
    }
    return refs
  }
}

/**
 * Ship 1: clean raw model output into a persistable session title.
 * First line only (chatty models append explanations), surrounding quote /
 * book-title wrappers and edge punctuation stripped, whitespace collapsed,
 * TITLE_MAX_LEN enforced with deriveTitle's ellipsis rule. Returns '' when
 * nothing usable remains (empty / punctuation-only) — caller keeps the
 * placeholder.
 */
function sanitizeAutoTitle(raw: string): string {
  const firstLine = (raw.split(/\r?\n/, 1)[0] ?? '').replace(/\s+/g, ' ').trim()
  const stripped = firstLine
    .replace(/^[「」『』"“”'‘’`《》〈〉【】<>«»]+|[「」『』"“”'‘’`《》〈〉【】<>«»。．.!！?？:：;；,，、~～…—-]+$/g, '')
    .trim()
  if (!/[\p{L}\p{N}]/u.test(stripped)) return ''
  if (stripped.length <= TITLE_MAX_LEN) return stripped
  return stripped.slice(0, TITLE_MAX_LEN) + '…'
}

function deriveTitle(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= TITLE_MAX_LEN) return flat
  return flat.slice(0, TITLE_MAX_LEN) + '…'
}

function byUpdatedAtDesc(a: SessionRef, b: SessionRef): number {
  return b.updatedAt.localeCompare(a.updatedAt)
}
