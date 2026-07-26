import { describe, expect, it } from 'vitest'
import type { AgentContext, AgentDelta, AgentRuntime, AgentRuntimeRequest } from '@muses/writing-core'
import {
  encodeStoryFrameDocumentV2,
} from '@muses/writing-formats'
import type { StoryFrameDocumentV2 } from '@muses/writing-contracts'
import {
  ArchitectAgent,
  deriveV2ResumeState,
  isArchitectOutputV2,
  mergeV1ResumeText,
  mergeV2ResumeText,
  type ArchitectInput,
} from './architect'
import {
  tryCompletePendingHooksSection,
  tryCompleteVolumeMapSection,
} from './architect-section-complete'
import type {
  SectionCheckpoint,
  StoryFrameFieldCheckpoint,
} from './section-boundary-detector'

const ARCHITECT_INPUT: ArchitectInput = {
  bookTitle: 'Test Book',
  genre: '玄幻',
  platform: 'web',
  targetChapters: 100,
  chapterWordCount: 2000,
  // Streaming detector fixtures are V1 five-section; keep explicit V1 for zero-regression.
  foundationVersion: 1,
}

const ARCHITECT_INPUT_V2: ArchitectInput = {
  ...ARCHITECT_INPUT,
  foundationVersion: 2,
}

const COMPLETE_OUTPUT = [
  '=== SECTION: story_frame ===\nFrame.\n',
  '=== SECTION: volume_map ===\nMap.\n',
  '=== SECTION: roles ===\nRoles.\n',
  '=== SECTION: book_rules ===\nRules.\n',
  '=== SECTION: pending_hooks ===\nHooks.\n',
].join('')

const storyFrameDocV2: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: 'theme_tone',
      theme: '成长',
      tone: '冷峻',
      emotionalPromise: '破局',
      protagonistDirection: '直面',
    },
    {
      id: 'conflict_stakes',
      coreConflict: '灭门',
      stakes: '身家',
      protagonistEntryId: 'codex:character:shen',
      opponentEntryIds: ['codex:character:wang', 'codex:character:li'],
    },
    { id: 'stage_layers', frontstage: '江湖', backstage: '朝堂' },
    {
      id: 'ending_objective',
      finalImage: '雪',
      objective: '真相公开',
    },
  ],
}

function majorV2(
  id: string,
  name: string,
  role: 'protagonist' | 'antagonist' | 'ally',
) {
  return {
    id,
    kind: 'character' as const,
    name,
    data: {
      role,
      contrastDetail: '反差',
      motivation: { surface: '面', hidden: '隐' },
      weaknesses: ['弱'],
      blindSpots: ['盲'],
      quirkAllowlist: ['咬唇'],
      signatureTics: ['轻叩'],
      voice: { sentenceLength: 'short' as const },
      growthArc: {
        initialFlaw: 'f',
        currentStage: 'denial',
        milestoneChapters: [] as number[],
      },
      behavioralConstraints: ['锁'],
      knownInfo: [] as string[],
      unknownInfo: [] as string[],
    },
  }
}

const volumeMapV2 = `---VOLUME---
id: V001
title: 起
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---VOLUME---
id: V002
title: 承
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---VOLUME---
id: V003
title: 转
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---VOLUME---
id: V004
title: 合
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---VOLUME---
id: V005
title: 终
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---PACING_PRINCIPLES---
1. p1
2. p2
3. p3
4. p4
5. p5
6. p6
---END_VOLUME_MAP---
`

const hooksV2 = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 灭门真凶 | mystery | planted | 0 | 0 | 揭开 | slow-burn | true |  |
| H002 | 旧剑 | promise | planted | 0 | 0 | 重铸 | mid-arc | false |  |
| H003 | 债 | debt | planted | 0 | 0 | 还清 | near-term | false |  |
`

function completeV2Output(): string {
  const codex = [
    majorV2('codex:character:shen', '沈砚', 'protagonist'),
    majorV2('codex:character:wang', '王长老', 'antagonist'),
    majorV2('codex:character:li', '李捕头', 'ally'),
  ]
  return [
    '=== SECTION: story_frame ===',
    encodeStoryFrameDocumentV2(storyFrameDocV2),
    '=== SECTION: volume_map ===',
    volumeMapV2,
    '=== SECTION: codex_entries ===',
    JSON.stringify(codex, null, 2),
    '=== SECTION: pending_hooks ===',
    hooksV2,
  ].join('\n')
}

function makeContext(
  runtime: AgentRuntime,
  extras?: { readonly onAgentDelta?: (d: AgentDelta) => void },
): AgentContext {
  return {
    runtime,
    bus: { emit() {} } as never,
    bookId: 'book-1',
    chapter: 0,
    stage: 'architecting',
    route: { matched: true, provider: 'test', model: 'test-model', temperature: 0.7 } as never,
    ...(extras?.onAgentDelta ? { onAgentDelta: extras.onAgentDelta } : {}),
  } as AgentContext
}

/** Expose protected parseResponse for focused V2 canonicalize tests. */
class ParseProbe extends ArchitectAgent {
  parse(raw: string, foundationVersion: 1 | 2 = 2) {
    return this.parseResponse(
      raw,
      {
        bookTitle: '测',
        genre: '仙侠',
        platform: '起点',
        targetChapters: 100,
        chapterWordCount: 3000,
        foundationVersion,
      },
      {
        bookId: 'b',
        stage: 'architecting',
        chapter: 0,
        route: { provider: 'mock', model: 'm' },
        runtime: {} as never,
      } as AgentContext,
    )
  }
}

describe('ArchitectAgent.invokeStreaming', () => {
  it('emits text and thinking deltas through ctx.onAgentDelta', async () => {
    const deltas: AgentDelta[] = []
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onThinkingDelta?.('想')
        callbacks.onTextDelta?.(COMPLETE_OUTPUT)
        return { content: COMPLETE_OUTPUT, sessionId: 'session-delta' }
      },
    } as AgentRuntime

    await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT,
      makeContext(runtime, { onAgentDelta: (d) => deltas.push(d) }),
      {
        onSectionComplete: () => {},
        onPartialUpdate: () => {},
      },
    )

    expect(deltas).toEqual([
      { agent: 'architect', stage: 'architecting', kind: 'thinking', delta: '想' },
      { agent: 'architect', stage: 'architecting', kind: 'text', delta: COMPLETE_OUTPUT },
    ])
  })

  it('streams text through SectionBoundaryDetector and parses final output', async () => {
    const completed: SectionCheckpoint[] = []
    let capturedReq: AgentRuntimeRequest | undefined
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(req, callbacks) {
        capturedReq = req
        for (const chunk of COMPLETE_OUTPUT.match(/.{1,25}/gs) ?? []) {
          callbacks.onTextDelta?.(chunk)
        }
        return { content: COMPLETE_OUTPUT, sessionId: 'session-1' }
      },
    } as AgentRuntime

    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT,
      makeContext(runtime),
      {
        onSectionComplete: (cp) => completed.push(cp),
        onPartialUpdate: () => {},
      },
    )

    expect(capturedReq?.messages.map((m) => m.role)).toEqual(['system', 'user'])
    expect(capturedReq?.messages.find((m) => m.role === 'user')?.content).not.toContain(
      'foundationVersion',
    )
    expect(completed.map((cp) => cp.field)).toEqual([
      'storyFrame',
      'volumeMap',
      'roles',
      'bookRules',
      'pendingHooks',
    ])
    expect(out.storyFrame).toBe('Frame.')
    expect(out.pendingHooks).toBe('Hooks.')
    expect(Object.keys(out)).not.toContain('foundationVersion')
  })

  it('adds assistant prefill and continuation user message when resuming', async () => {
    let capturedReq: AgentRuntimeRequest | undefined
    const resumedDelta = [
      '=== SECTION: roles ===\nRoles.\n',
      '=== SECTION: book_rules ===\nRules.\n',
      '=== SECTION: pending_hooks ===\nHooks.\n',
    ].join('')
    const prefill = [
      '=== SECTION: story_frame ===\nFrame.\n',
      '=== SECTION: volume_map ===\nMap.\n',
    ].join('')
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(req, callbacks) {
        capturedReq = req
        callbacks.onTextDelta?.(resumedDelta)
        return { content: resumedDelta, sessionId: 'session-1' }
      },
    } as AgentRuntime

    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT,
      makeContext(runtime),
      {
        onSectionComplete: () => {},
        onPartialUpdate: () => {},
      },
      {
        prefill,
        resumeState: {
          alreadyComplete: ['storyFrame', 'volumeMap'],
          activeField: null,
          activeBuffer: '',
        },
      },
    )

    expect(capturedReq?.messages.map((m) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ])
    expect(capturedReq?.messages[2]?.content).toBe(prefill)
    expect(capturedReq?.messages[3]?.content).toContain('继续')
    expect(out.storyFrame).toBe('Frame.')
    expect(out.volumeMap).toBe('Map.')
    expect(out.roles).toBe('Roles.')
  })

  it('V1 resume: full SECTION replay merges without duplicate markers and matches checkpoints', async () => {
    const completed: SectionCheckpoint[] = []
    const prefill = [
      '=== SECTION: story_frame ===\nFrame.\n',
      '=== SECTION: volume_map ===\nhalf\n',
    ].join('')
    // Direct unit: marker-leading replay drops prefill (incl. partial volume).
    expect(mergeV1ResumeText(prefill, COMPLETE_OUTPUT)).toBe(COMPLETE_OUTPUT)
    expect(COMPLETE_OUTPUT.match(/=== SECTION: story_frame ===/g)).toHaveLength(1)

    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.(COMPLETE_OUTPUT)
        return { content: COMPLETE_OUTPUT, sessionId: 'session-v1-full-replay' }
      },
    } as AgentRuntime

    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT,
      makeContext(runtime),
      {
        onSectionComplete: (cp) => completed.push(cp),
        onPartialUpdate: () => {},
      },
      {
        prefill,
        resumeState: {
          alreadyComplete: ['storyFrame'],
          activeField: 'volumeMap',
          activeBuffer: 'half\n',
        },
      },
    )

    const byField = Object.fromEntries(completed.map((cp) => [cp.field, cp.content]))
    // Durable storyFrame was already complete; detector may skip re-emit.
    // Final parse must match the durable + later checkpoint contents.
    expect(out.storyFrame).toBe('Frame.')
    expect(out.volumeMap).toBe(byField.volumeMap ?? 'Map.')
    expect(out.roles).toBe(byField.roles)
    expect(out.bookRules).toBe(byField.bookRules)
    expect(out.pendingHooks).toBe(byField.pendingHooks)
    expect(out.rawResponse.match(/=== SECTION: story_frame ===/g)).toHaveLength(1)
    expect(out.rawResponse.match(/=== SECTION: volume_map ===/g)).toHaveLength(1)
    expect(out.rawResponse).not.toContain('half\n=== SECTION: story_frame')
  })

  it('V1 mergeV1ResumeText: append when continuation has no marker or prose before marker', () => {
    const prefill = '=== SECTION: story_frame ===\nFrame.\n=== SECTION: volume_map ===\nhalf'
    expect(mergeV1ResumeText(prefill, '\nmore')).toBe(`${prefill}\nmore`)
    expect(mergeV1ResumeText(prefill, 'glue=== SECTION: roles ===\nRoles.\n')).toBe(
      `${prefill}glue=== SECTION: roles ===\nRoles.\n`,
    )
    const fromRoles = '=== SECTION: roles ===\nRoles.\n=== SECTION: book_rules ===\nRules.\n=== SECTION: pending_hooks ===\nHooks.\n'
    expect(mergeV1ResumeText(prefill, fromRoles)).toBe(`${prefill.trimEnd()}\n${fromRoles}`)
  })

  it('V1 mergeV1ResumeText: discovers legacy non-standalone V1 markers', () => {
    const prefill = '=== SECTION: story_frame ===\nFrame.\n=== SECTION: volume_map ===\nhalf'
    // No newline between marker and body — V2 standalone grammar misses this; V1 does not.
    const legacyReplay = [
      '=== SECTION: story_frame ===Frame.',
      '=== SECTION: volume_map ===Map.',
      '=== SECTION: roles ===Roles.',
      '=== SECTION: book_rules ===Rules.',
      '=== SECTION: pending_hooks ===Hooks.',
    ].join('\n')
    expect(mergeV1ResumeText(prefill, legacyReplay)).toBe(legacyReplay)

    const leadingWsRoles = '  === SECTION: roles ===Roles.\n=== SECTION: book_rules ===Rules.\n=== SECTION: pending_hooks ===Hooks.\n'
    expect(mergeV1ResumeText(prefill, leadingWsRoles)).toBe(
      `${prefill.trimEnd()}\n${leadingWsRoles.trimStart()}`,
    )
  })

  it('flushes the active section as partial when the stream aborts', async () => {
    const partials: Array<{ field: string; buffer: string }> = []
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.('=== SECTION: story_frame ===\nHalf frame')
        throw abortError
      },
    } as AgentRuntime

    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT,
        makeContext(runtime),
        {
          onSectionComplete: () => {},
          onPartialUpdate: (field, buffer) => partials.push({ field, buffer }),
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(partials).toEqual([{ field: 'storyFrame', buffer: 'Half frame' }])
  })

  /**
   * ⛔ RETIRED WITH THE V2 TEXT PATH (plan C Task 2). Not deleted until Task 6.
   *
   * These exercised the sentinel-stream detector + resume text merger. The tool
   * path has no stream text to segment and no prefill to merge, so each case is
   * either re-covered in architect.tool-streaming.test.ts / architect.tool-resume.test.ts,
   * or describes a failure mode the new design makes unreachable by construction.
   *
   * | retired case | replacement |
   * |---|---|
   * | V2: streams four sections, emits story_frame semantics, loads V2 system prompt | tool-streaming: "delivers all four sections and matches what the text path would parse" (asserts V2 prompt + tool list) + "emits one semantic checkpoint per story frame field, in order" |
   * | V2 resume: provider replay of the completed prefix is merged without duplicate SECTIONs | tool-resume: "replays accepted sections as tool calls plus tool results" — replay is a message we construct, never provider bytes, so duplicate SECTIONs cannot occur |
   * | V2 resume: rejects replay edits to immutable completed sections before new checkpoints | unreachable by construction: completed sections are our stored canonical text; the provider never restates them |
   * | V2 resume: rejects unmarked bytes after a completed prefix before any checkpoint | unreachable by construction: no prefix-continuation contract; sections arrive only as tool args |
   * | V2 resume: an unknown marker cannot bypass invalid completed-prefix bytes | unreachable by construction: markers no longer carry meaning on the wire |
   * | V2 resume: rejects a resumeState that does not describe the prefill bytes | unreachable by construction: resume carries a section map, not bytes + a parallel state to disagree with |
   * | V2 resume: keeps a codec-valid pending_hooks row prefix partial until new bytes arrive | tool-resume: "regenerates an interrupted section whole instead of stitching text" — partials are dropped, never resumed mid-row |
   * | V2 resume: accepts an explicitly complete pending_hooks snapshot | tool-resume: "carries completed sections into the final output unchanged" |
   * | V2 resume: provider may replay the full prefix while replacing an active partial | tool-resume: "regenerates an interrupted section whole instead of stitching text" |
   * | V2 abort names the codec violation for each rejected section | tool-streaming: "re-asks for a rejected section and only completes it once" (structured errors[].path/fix) + "throws once tool errors exceed maxToolErrors" (last failure detail reaches the message) |
   */
  it.skip('V2: streams four sections, emits story_frame semantics, loads V2 system prompt', async () => {
    const completed: SectionCheckpoint[] = []
    const semantics: StoryFrameFieldCheckpoint[] = []
    let capturedReq: AgentRuntimeRequest | undefined
    const full = completeV2Output()
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(req, callbacks) {
        capturedReq = req
        // chunk-split to exercise detector feed path
        for (const chunk of full.match(/.{1,40}/gs) ?? []) {
          callbacks.onTextDelta?.(chunk)
        }
        return { content: full, sessionId: 'session-v2' }
      },
    } as AgentRuntime

    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT_V2,
      makeContext(runtime),
      {
        onSectionComplete: (cp) => completed.push(cp),
        onPartialUpdate: () => {},
        onSemanticCheckpoint: (cp) => semantics.push(cp),
      },
    )

    // system prompt = architect.md V2 (not architect-v1)
    const system = capturedReq?.messages.find((m) => m.role === 'system')?.content ?? ''
    expect(system).toContain('=== SECTION: codex_entries ===')
    expect(system).toContain('=== SECTION: story_frame ===')
    expect(system).not.toContain('=== SECTION: roles ===')
    expect(system).not.toContain('=== SECTION: book_rules ===')

    const user = capturedReq?.messages.find((m) => m.role === 'user')?.content ?? ''
    expect(user).toContain('foundationVersion：2')
    expect(user).toMatch(/codex_entries/)

    // four V2 section completes (no roles/bookRules)
    expect(completed.map((cp) => cp.field)).toEqual([
      'storyFrame',
      'volumeMap',
      'codexEntries',
      'pendingHooks',
    ])

    // story_frame field-level semantic checkpoints while streaming
    expect(semantics.length).toBeGreaterThanOrEqual(4)
    expect(semantics.some((s) => s.target.field === 'theme')).toBe(true)
    expect(semantics.some((s) => s.target.cardId === 'theme_tone')).toBe(true)
    expect(
      semantics.every(
        (s) =>
          !s.sectionBuffer.includes('=== SECTION: volume_map ===') &&
          !s.sectionBuffer.includes('=== SECTION: codex_entries ===') &&
          !s.sectionBuffer.includes('=== SECTION: pending_hooks ==='),
      ),
    ).toBe(true)

    expect(isArchitectOutputV2(out)).toBe(true)
    if (isArchitectOutputV2(out)) {
      expect(out.foundationVersion).toBe(2)
      expect(out.codexEntries).toHaveLength(3)
      expect(out.storyFrameDocument.cards).toHaveLength(4)
      expect(out.draft.schemaVersion).toBe(2)
      expect(out.storyFrame).toContain('---END_STORY_FRAME---')
    }
  })

  it.skip('V2 resume: provider replay of the completed prefix is merged without duplicate SECTIONs', async () => {
    const full = completeV2Output()
    const codexStart = full.indexOf('=== SECTION: codex_entries ===')
    const prefill = full.slice(0, codexStart).trimEnd()
    const completed: SectionCheckpoint[] = []
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        // Some providers replay the full assistant prefix on resume.
        callbacks.onTextDelta?.(full)
        return { content: full, sessionId: 'session-v2-resume-replay' }
      },
    } as AgentRuntime

    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT_V2,
      makeContext(runtime),
      {
        onSectionComplete: (cp) => completed.push(cp),
        onPartialUpdate: () => {},
      },
      {
        prefill,
        resumeState: {
          alreadyComplete: ['storyFrame', 'volumeMap'],
          activeField: null,
          activeBuffer: '',
        },
      },
    )

    expect(out.foundationVersion).toBe(2)
    expect(out.rawResponse.match(/=== SECTION: story_frame ===/g)).toHaveLength(1)
    expect(out.rawResponse.match(/=== SECTION: volume_map ===/g)).toHaveLength(1)
    expect(completed.map((cp) => cp.field)).toEqual(['codexEntries', 'pendingHooks'])
  })

  it.skip('V2 resume: rejects replay edits to immutable completed sections before new checkpoints', async () => {
    const full = completeV2Output()
    const codexStart = full.indexOf('=== SECTION: codex_entries ===')
    const prefill = full.slice(0, codexStart).trimEnd()
    const changedReplay = full.replace('成长', '篡改主题')
    const resumeState = {
      alreadyComplete: ['storyFrame', 'volumeMap'] as const,
      activeField: null,
      activeBuffer: '',
    }
    expect(() => mergeV2ResumeText(prefill, changedReplay, resumeState)).toThrow(
      /changed immutable completed section story_frame/,
    )

    const completed: SectionCheckpoint[] = []
    const partials: string[] = []
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.(changedReplay)
        return { content: changedReplay, sessionId: 'session-v2-mutated-replay' }
      },
    } as AgentRuntime
    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT_V2,
        makeContext(runtime),
        {
          onSectionComplete: (checkpoint) => completed.push(checkpoint),
          onPartialUpdate: (field) => partials.push(field),
        },
        { prefill, resumeState },
      ),
    ).rejects.toThrow(/V2 sections failed the format contract/)
    expect(completed).toEqual([])
    expect(partials).toEqual([])
  })

  it.skip('V2 resume: rejects unmarked bytes after a completed prefix before any checkpoint', async () => {
    const full = completeV2Output()
    const codexStart = full.indexOf('=== SECTION: codex_entries ===')
    const prefill = full.slice(0, codexStart).trimEnd()
    const invalidContinuation = `orphan continuation bytes\n${full.slice(codexStart)}`
    const resumeState = {
      alreadyComplete: ['storyFrame', 'volumeMap'] as const,
      activeField: null,
      activeBuffer: '',
    }
    expect(() => mergeV2ResumeText(prefill, invalidContinuation, resumeState)).toThrow(
      /continuation after complete sections must start with a SECTION marker/,
    )

    const completed: SectionCheckpoint[] = []
    const partials: string[] = []
    const semantics: StoryFrameFieldCheckpoint[] = []
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.('orphan continuation bytes\n')
        callbacks.onTextDelta?.(full.slice(codexStart))
        return { content: invalidContinuation, sessionId: 'session-v2-orphan-prefix' }
      },
    } as AgentRuntime

    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT_V2,
        makeContext(runtime),
        {
          onSectionComplete: (checkpoint) => completed.push(checkpoint),
          onPartialUpdate: (field) => partials.push(field),
          onSemanticCheckpoint: (checkpoint) => semantics.push(checkpoint),
        },
        { prefill, resumeState },
      ),
    ).rejects.toThrow(/V2 sections failed the format contract: codexEntries, pendingHooks/)
    expect(completed).toEqual([])
    expect(partials).toEqual([])
    expect(semantics).toEqual([])
  })

  it.skip('V2 resume: an unknown marker cannot bypass invalid completed-prefix bytes', async () => {
    const full = completeV2Output()
    const codexStart = full.indexOf('=== SECTION: codex_entries ===')
    const prefill = full.slice(0, codexStart).trimEnd()
    const invalidContinuation = [
      'orphan continuation bytes\n',
      '=== SECTION: unknown-replay ===\n',
      full.slice(codexStart),
    ].join('')
    const resumeState = {
      alreadyComplete: ['storyFrame', 'volumeMap'] as const,
      activeField: null,
      activeBuffer: '',
    }
    expect(() => mergeV2ResumeText(prefill, invalidContinuation, resumeState)).toThrow(
      /continuation after complete sections must start with a SECTION marker/,
    )

    const completed: SectionCheckpoint[] = []
    const partials: string[] = []
    const semantics: StoryFrameFieldCheckpoint[] = []
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.(invalidContinuation)
        return { content: invalidContinuation, sessionId: 'session-v2-unknown-prefix' }
      },
    } as AgentRuntime

    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT_V2,
        makeContext(runtime),
        {
          onSectionComplete: (checkpoint) => completed.push(checkpoint),
          onPartialUpdate: (field) => partials.push(field),
          onSemanticCheckpoint: (checkpoint) => semantics.push(checkpoint),
        },
        { prefill, resumeState },
      ),
    ).rejects.toThrow(/V2 sections failed the format contract: codexEntries, pendingHooks/)
    expect(completed).toEqual([])
    expect(partials).toEqual([])
    expect(semantics).toEqual([])
  })

  it.skip('V2 resume: rejects a resumeState that does not describe the prefill bytes', async () => {
    const full = completeV2Output()
    const codexStart = full.indexOf('=== SECTION: codex_entries ===')
    const prefill = full.slice(0, codexStart).trimEnd()
    let streamCalled = false
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream() {
        streamCalled = true
        throw new Error('stream must not run for an invalid resume')
      },
    } as AgentRuntime

    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT_V2,
        makeContext(runtime),
        {
          onSectionComplete: () => {},
          onPartialUpdate: () => {},
        },
        {
          prefill,
          resumeState: {
            alreadyComplete: ['storyFrame'],
            activeField: 'volumeMap',
            activeBuffer: 'different bytes',
          },
        },
      ),
    ).rejects.toThrow(/prefill and resumeState describe different canonical bytes/)
    expect(streamCalled).toBe(false)
  })

  it.skip('V2 resume: keeps a codec-valid pending_hooks row prefix partial until new bytes arrive', async () => {
    const full = completeV2Output()
    const pendingMarker = '=== SECTION: pending_hooks ==='
    const pendingStart = full.indexOf(pendingMarker)
    const hookLines = hooksV2.trimEnd().split('\n')
    const oneRow = hookLines.slice(0, 3).join('\n')
    const prefill = `${full.slice(0, pendingStart)}${pendingMarker}\n${oneRow}`

    expect(deriveV2ResumeState(prefill)).toEqual({
      alreadyComplete: ['storyFrame', 'volumeMap', 'codexEntries'],
      activeField: 'pendingHooks',
      activeBuffer: oneRow,
    })

    const emptyRuntime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream() {
        return { content: '', sessionId: 'session-v2-hooks-empty' }
      },
    } as AgentRuntime
    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT_V2,
        makeContext(emptyRuntime),
        {
          onSectionComplete: () => {},
          onPartialUpdate: () => {},
        },
        {
          prefill,
          resumeState: {
            alreadyComplete: ['storyFrame', 'volumeMap', 'codexEntries'],
            activeField: 'pendingHooks',
            activeBuffer: oneRow,
          },
        },
      ),
    ).rejects.toThrow(/V2 sections failed the format contract: pendingHooks/)

    const remainingRows = `\n${hookLines.slice(3).join('\n')}`
    const completed: SectionCheckpoint[] = []
    const continuingRuntime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.(remainingRows)
        return { content: remainingRows, sessionId: 'session-v2-hooks-continued' }
      },
    } as AgentRuntime
    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT_V2,
      makeContext(continuingRuntime),
      {
        onSectionComplete: (checkpoint) => completed.push(checkpoint),
        onPartialUpdate: () => {},
      },
      {
        prefill,
        resumeState: {
          alreadyComplete: ['storyFrame', 'volumeMap', 'codexEntries'],
          activeField: 'pendingHooks',
          activeBuffer: oneRow,
        },
      },
    )
    expect(out.pendingHooks).toContain('H003')
    expect(completed.map((checkpoint) => checkpoint.field)).toEqual(['pendingHooks'])
  })

  it.skip('V2 resume: accepts an explicitly complete pending_hooks snapshot', async () => {
    const prefill = completeV2Output()
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream() {
        return { content: '', sessionId: 'session-v2-hooks-complete' }
      },
    } as AgentRuntime
    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT_V2,
      makeContext(runtime),
      {
        onSectionComplete: () => {},
        onPartialUpdate: () => {},
      },
      {
        prefill,
        resumeState: {
          alreadyComplete: ['storyFrame', 'volumeMap', 'codexEntries', 'pendingHooks'],
          activeField: null,
          activeBuffer: '',
        },
      },
    )
    expect(out.foundationVersion).toBe(2)
    expect(out.pendingHooks).toContain('H003')
  })

  it.skip('V2 resume: provider may replay the full prefix while replacing an active partial', async () => {
    const full = completeV2Output()
    const pendingMarker = '=== SECTION: pending_hooks ==='
    const pendingStart = full.indexOf(pendingMarker)
    const oneRow = hooksV2.trimEnd().split('\n').slice(0, 3).join('\n')
    const prefill = `${full.slice(0, pendingStart)}${pendingMarker}\n${oneRow}`
    const resumeState = {
      alreadyComplete: ['storyFrame', 'volumeMap', 'codexEntries'] as const,
      activeField: 'pendingHooks' as const,
      activeBuffer: oneRow,
    }
    const changedActiveReplay = full.replace('灭门真凶', '改写已保存的第一条')
    expect(() => mergeV2ResumeText(prefill, changedActiveReplay, resumeState)).toThrow(
      /changed immutable active prefix pending_hooks/,
    )
    const changedCompleted: SectionCheckpoint[] = []
    const changedPartials: string[] = []
    const changedRuntime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.(changedActiveReplay)
        return { content: changedActiveReplay, sessionId: 'session-v2-changed-active' }
      },
    } as AgentRuntime
    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT_V2,
        makeContext(changedRuntime),
        {
          onSectionComplete: (checkpoint) => changedCompleted.push(checkpoint),
          onPartialUpdate: (field) => changedPartials.push(field),
        },
        { prefill, resumeState },
      ),
    ).rejects.toThrow(/V2 sections failed the format contract: pendingHooks/)
    expect(changedCompleted).toEqual([])
    expect(changedPartials).toEqual([])

    const spacedActiveReplay = full.replace(
      `${pendingMarker}\n${oneRow}`,
      `${pendingMarker}\n ${oneRow}`,
    )
    expect(() => mergeV2ResumeText(prefill, spacedActiveReplay, resumeState)).toThrow(
      /changed immutable active prefix pending_hooks/,
    )
    const spacedCompleted: SectionCheckpoint[] = []
    const spacedPartials: string[] = []
    const spacedRuntime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.(spacedActiveReplay)
        return { content: spacedActiveReplay, sessionId: 'session-v2-spaced-active' }
      },
    } as AgentRuntime
    await expect(
      new ArchitectAgent().invokeStreaming(
        ARCHITECT_INPUT_V2,
        makeContext(spacedRuntime),
        {
          onSectionComplete: (checkpoint) => spacedCompleted.push(checkpoint),
          onPartialUpdate: (field) => spacedPartials.push(field),
        },
        { prefill, resumeState },
      ),
    ).rejects.toThrow(/V2 sections failed the format contract: pendingHooks/)
    expect(spacedCompleted).toEqual([])
    expect(spacedPartials).toEqual([])

    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req, callbacks) {
        callbacks.onTextDelta?.(full)
        return { content: full, sessionId: 'session-v2-active-replay' }
      },
    } as AgentRuntime

    const out = await new ArchitectAgent().invokeStreaming(
      ARCHITECT_INPUT_V2,
      makeContext(runtime),
      {
        onSectionComplete: () => {},
        onPartialUpdate: () => {},
      },
      {
        prefill,
        resumeState,
      },
    )
    expect(out.pendingHooks).toContain('H003')
    expect(out.rawResponse.match(/=== SECTION: pending_hooks ===/g)).toHaveLength(1)
  })

  it('V2 final parse: whitespace-padded volume/hooks normalize to detector canonical', () => {
    // Trailing blanks are non-canonical as raw strings but accepted after the
    // same trim the strict parser / tryComplete path already applies — not repair.
    const paddedVolume = `${volumeMapV2.trimEnd()}\n\n`
    const paddedHooks = `${hooksV2.trimEnd()}\n\n`
    expect(paddedVolume).not.toBe(volumeMapV2.trim())
    expect(paddedHooks).not.toBe(hooksV2.trim())
    const volumeOk = tryCompleteVolumeMapSection(paddedVolume)
    const hooksOk = tryCompletePendingHooksSection(paddedHooks)
    expect(volumeOk.complete).toBe(true)
    expect(hooksOk.complete).toBe(true)
    if (!volumeOk.complete || !hooksOk.complete) return

    const raw = completeV2Output()
      .replace(volumeMapV2, paddedVolume)
      .replace(hooksV2, paddedHooks)
    const out = new ParseProbe().parse(raw, 2)
    expect(isArchitectOutputV2(out)).toBe(true)
    if (!isArchitectOutputV2(out)) return

    expect(out.volumeMap).toBe(volumeOk.canonical)
    expect(out.pendingHooks).toBe(hooksOk.canonical)
    expect(out.draft.volume_map).toBe(volumeOk.canonical)
    expect(out.draft.pending_hooks).toBe(hooksOk.canonical)
  })

  /**
   * Regression (draft-10, 2026-07-26): every V2 section streamed in full and the
   * abort still read like a dropped connection. The message must name the codec
   * violation per field so the failure is actionable instead of looking like a
   * transport error.
   */
  it.skip('V2 abort names the codec violation for each rejected section', async () => {
    const brokenVolume = volumeMapV2.replaceAll('---END_VOLUME---\n\n', '---END_VOLUME---\n')
    const brokenHooks = hooksV2
      .replaceAll('| H00', '| hook-00')
      .replaceAll(' planted ', ' open ')
    const full = completeV2Output()
      .replace(volumeMapV2, brokenVolume)
      .replace(hooksV2, brokenHooks)
    const runtime = {
      async execute() {
        throw new Error('execute should not be used')
      },
      async stream(_req: AgentRuntimeRequest, callbacks: { onTextDelta?: (d: string) => void }) {
        callbacks.onTextDelta?.(full)
        return { content: full, sessionId: 'session-v2-format-violations' }
      },
    } as unknown as AgentRuntime

    const error = await new ArchitectAgent()
      .invokeStreaming(ARCHITECT_INPUT_V2, makeContext(runtime), {
        onSectionComplete: () => {},
        onPartialUpdate: () => {},
      })
      .then(
        () => null,
        (thrown: unknown) => thrown as Error,
      )

    expect(error).toBeInstanceOf(Error)
    // Field list stays greppable; the diagnostics follow it.
    expect(error?.message).toMatch(/V2 sections failed the format contract: volumeMap, pendingHooks/)
    expect(error?.message).toContain('not canonical sentinel v1')
    expect(error?.message).toContain('hook-001')
    // story_frame / codex_entries were valid — they must not be blamed.
    expect(error?.message).not.toContain('storyFrame:')
    expect(error?.message).not.toContain('codexEntries:')
  })

  it('V2 final parse: still rejects repair-only malformed volume/hooks', () => {
    const brokenVolume = volumeMapV2.replaceAll('---VOLUME---', '---volume---')
    const brokenHooks = hooksV2.replaceAll('planted', 'PLANTED').replaceAll('true', 'YES')
    const raw = completeV2Output()
      .replace(volumeMapV2, brokenVolume)
      .replace(hooksV2, brokenHooks)
    expect(() => new ParseProbe().parse(raw, 2)).toThrow(/volume_map parse failed/)
  })
})
