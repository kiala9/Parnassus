import { describe, expect, it } from 'vitest'
import type { AgentContext, AgentDelta, AgentRuntime, AgentRuntimeRequest } from '@muses/writing-core'
import {
  encodeStoryFrameDocumentV2,
} from '@muses/writing-formats'
import type { StoryFrameDocumentV2, SynopsisSubmission } from '@muses/writing-contracts'
import {
  ArchitectAgent,
  isArchitectOutputV2,
  mergeV1ResumeText,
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

const synopsisV2: SynopsisSubmission = {
  text: '《雪尽处》说的是沈砚追查灭门旧案时，必须一路走到旧秩序的尽头，才可能看见被大雪掩埋的真相。他被迫效忠的门派正是疑凶藏身之处，每查近一步，都会把仅存同门和自己的退路押上赌桌。唯一能帮他的，是一册会在谎言附近浮出残缺墨迹的旧案簿：它不能直接给出答案，却能把互相矛盾的证词钉在同一页上。可案簿每显出一条线索，沈砚就会遗忘一段与死者有关的记忆。当他终于发现最后一页写着自己的名字，他必须在真相彻底现形之前决定，究竟要救下仍活着的人，还是找回那个可能根本不值得纪念的自己。',
  coverage: {
    titleExplanation: '走到旧秩序和大雪掩埋真相的尽头，解释书名',
    crisis: '追查门派内的灭门真凶会危及自己和仅存同门',
    cheatMechanism: '旧案簿能标记谎言与矛盾证词，但会夺走相关记忆',
    hook: '最后一页为何写着沈砚的名字，以及他最终会选择谁',
  },
}

function completeV2Output(): string {
  const codex = [
    majorV2('codex:character:shen', '沈砚', 'protagonist'),
    majorV2('codex:character:wang', '王长老', 'antagonist'),
    majorV2('codex:character:li', '李捕头', 'ally'),
  ]
  return [
    '=== SECTION: story_frame ===',
    '=== SYNOPSIS ===',
    JSON.stringify(synopsisV2, null, 2),
    '=== STORY_FRAME ===',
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
  it('V2 final parse: still rejects repair-only malformed volume/hooks', () => {
    const brokenVolume = volumeMapV2.replaceAll('---VOLUME---', '---volume---')
    const brokenHooks = hooksV2.replaceAll('planted', 'PLANTED').replaceAll('true', 'YES')
    const raw = completeV2Output()
      .replace(volumeMapV2, brokenVolume)
      .replace(hooksV2, brokenHooks)
    expect(() => new ParseProbe().parse(raw, 2)).toThrow(/volume_map parse failed/)
  })
})
