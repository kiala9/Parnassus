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
import { basename, dirname, join } from 'node:path'
import { genId, nowIso } from '@muses/writing-core'
import type {
  ChatMessage,
  ChatMessageMetadata,
  ChatSegment,
  FoundationInterviewV1,
  Session,
  SessionEvent,
  SessionRef,
  SessionScope,
} from '../../shared/session'
import { defaultPromptKeyFor } from './system-prompts'
import { normalizeFoundationInterview } from './foundation-session-normalize'

const SESSION_ID_PATTERN = /^session-[0-9a-z]+-[0-9a-z]+$/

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
      }
      session.updatedAt = now
    })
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
      delete session.foundationRecoveryError
      session.updatedAt = new Date().toISOString()
    })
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
      | { kind: 'ok' }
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
    session.updatedAt = nowIso()
    this.writeBack(this.locFrom(input), session)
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
        const backupPath = this.quarantineInvalidFoundation(path, candidate['foundationInterview'])
        const {
          foundationInterview: _invalidFoundation,
          ...recoverable
        } = candidate as unknown as Session
        void _invalidFoundation
        return {
          ...recoverable,
          foundationRecoveryError: backupPath
            ? `Foundation 立项状态损坏，已隔离备份到 ${backupPath}；Scratch 对话仍可恢复。`
            : 'Foundation 立项状态损坏，已隔离；Scratch 对话仍可恢复。',
        }
      }
      return {
        ...(candidate as unknown as Session),
        ...(foundationInterview ? { foundationInterview } : {}),
      }
    } catch {
      return null
    }
  }

  private writeFile(path: string, session: Session): void {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify(session, null, 2), 'utf8')
    renameSync(tmp, path)
  }

  private quarantineInvalidFoundation(path: string, foundationInterview: unknown): string | undefined {
    try {
      const serialized = JSON.stringify(foundationInterview, null, 2)
      const digest = createHash('sha256').update(serialized).digest('hex')
      const recoveryDir = join(dirname(path), '.foundation-recovery')
      const recoveryPath = join(
        recoveryDir,
        `${basename(path, '.json')}-${digest.slice(0, 20)}.json`,
      )
      if (!existsSync(recoveryPath)) {
        mkdirSync(recoveryDir, { recursive: true })
        writeFileSync(recoveryPath, JSON.stringify({
          version: 1,
          quarantinedAt: nowIso(),
          sourceSessionPath: path,
          foundationInterview,
        }, null, 2), 'utf8')
      }
      return recoveryPath
    } catch {
      return undefined
    }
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

function deriveTitle(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= TITLE_MAX_LEN) return flat
  return flat.slice(0, TITLE_MAX_LEN) + '…'
}

function byUpdatedAtDesc(a: SessionRef, b: SessionRef): number {
  return b.updatedAt.localeCompare(a.updatedAt)
}
