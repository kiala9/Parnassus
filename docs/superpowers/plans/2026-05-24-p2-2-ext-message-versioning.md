# P2-2 ext · Chat Message Versioning — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Spec:** [docs/superpowers/specs/2026-05-24-p2-2-ext-message-versioning-design.md](../specs/2026-05-24-p2-2-ext-message-versioning-design.md)

**Goal:** Add `< N/M >` version navigator to Retry. Each retry creates a sibling version in the same group; users navigate between siblings; active version drives multi-turn LLM context. Active persisted to session.json.

**Architecture:** 2 commits — backend (schema + IPC + store + handlers) then frontend (hook + Message + Thread + CSS). HEAD = dbc100b.

**Tech Stack:** unchanged from P2-2.

---

## Tasks

### Task 1: Backend — schema + SessionStore + IPCs

**Files:**
- `packages/desktop/shared/session.ts` AMEND (add fields to ChatMessage + Session)
- `packages/desktop/shared/ipc-contract.ts` AMEND (new IPC)
- `packages/desktop/preload/index.ts` AMEND (new method)
- `packages/desktop/renderer/src/types/global.d.ts` AMEND (mirror)
- `packages/desktop/main/sessions/session-store.ts` AMEND (new + modified methods)
- `packages/desktop/main/sessions/session-store.test.ts` AMEND (+4 it blocks)
- `packages/desktop/main/ipc/session-handlers.ts` AMEND (regenerate logic + new handler + activeMessages helper)
- `packages/desktop/main/ipc/session-handlers.test.ts` AMEND (+3 it blocks for versioning)

- [ ] **Step 1: Extend ChatMessage + Session in shared/session.ts**

```ts
// In ChatMessage interface, after metadata?
versionGroupId?: string
versionIndex?: number

// In Session interface, after events
activeVersionByGroup?: Record<string, number>
```

- [ ] **Step 2: Add IPC contract + preload + global.d.ts**

ipc-contract.ts IpcRequest:
```ts
'session:set-active-version': { sessionId: string; versionGroupId: string; versionIndex: number }
```

ipc-contract.ts IpcResponse:
```ts
'session:set-active-version': SessionRef
```

preload/index.ts session namespace:
```ts
setActiveVersion: (sessionId: string, versionGroupId: string, versionIndex: number): Promise<SessionRef> =>
  ipcRenderer.invoke('session:set-active-version', { sessionId, versionGroupId, versionIndex }),
```

global.d.ts: mirror the same method.

- [ ] **Step 3: Write failing tests for SessionStore versioning**

Add to packages/desktop/main/sessions/session-store.test.ts (within existing describe):

```ts
it('appendAssistantOnly with versionGroupId tags new msg + sets activeVersionByGroup', () => {
  const ref = store.createScratch({})
  const msg = store.appendAssistantOnly({
    id: ref.id, scope: 'scratch',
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
  store.appendAssistantOnly({ id: ref.id, scope: 'scratch', assistantText: 'plain' })
  const session = store.read({ id: ref.id, scope: 'scratch' })!
  expect(session.activeVersionByGroup ?? {}).toEqual({})
})

it('setActiveVersion mutates activeVersionByGroup + bumps updatedAt', async () => {
  const ref = store.createScratch({})
  store.appendAssistantOnly({ id: ref.id, scope: 'scratch', assistantText: 'v1', versionGroupId: 'grp-x', versionIndex: 0 })
  store.appendAssistantOnly({ id: ref.id, scope: 'scratch', assistantText: 'v2', versionGroupId: 'grp-x', versionIndex: 1 })
  const before = store.read({ id: ref.id, scope: 'scratch' })!
  await new Promise(r => setTimeout(r, 5))
  store.setActiveVersion({ id: ref.id, scope: 'scratch', versionGroupId: 'grp-x', versionIndex: 0 })
  const after = store.read({ id: ref.id, scope: 'scratch' })!
  expect(after.activeVersionByGroup?.['grp-x']).toBe(0)
  expect(after.updatedAt > before.updatedAt).toBe(true)
})

it('setActiveVersion throws when no message has that versionIndex in the group', () => {
  const ref = store.createScratch({})
  store.appendAssistantOnly({ id: ref.id, scope: 'scratch', assistantText: 'only', versionGroupId: 'grp-y', versionIndex: 0 })
  expect(() => store.setActiveVersion({ id: ref.id, scope: 'scratch', versionGroupId: 'grp-y', versionIndex: 5 })).toThrow()
})

it('dropMessagesAfter cleans activeVersionByGroup entries whose groupIds vanish entirely', () => {
  const ref = store.createScratch({})
  // Append user msg first via appendMessages so we have something to drop after
  const { userMsg } = store.appendMessages({
    id: ref.id, scope: 'scratch',
    userText: 'hi', assistantText: 'reply',
  })
  // Now manually tag the assistant as a group
  // (simulating retry-like state) — read, mutate, write back
  const sessionRead = store.read({ id: ref.id, scope: 'scratch' })!
  const assistantId = sessionRead.messages.find(m => m.role === 'assistant')!.id
  // Use setActiveVersion path... but no group exists yet. Skip: simulate the state by
  // appending another assistant via appendAssistantOnly with grouping:
  store.appendAssistantOnly({ id: ref.id, scope: 'scratch', assistantText: 'v2', versionGroupId: 'grp-z', versionIndex: 0 })
  store.appendAssistantOnly({ id: ref.id, scope: 'scratch', assistantText: 'v3', versionGroupId: 'grp-z', versionIndex: 1 })
  expect(store.read({ id: ref.id, scope: 'scratch' })!.activeVersionByGroup?.['grp-z']).toBe(1)
  // Drop everything after userMsg (inclusive=false) — removes both assistants in grp-z + the appendMessages assistant
  store.dropMessagesAfter({ id: ref.id, scope: 'scratch', messageId: userMsg.id, inclusive: false })
  const final = store.read({ id: ref.id, scope: 'scratch' })!
  expect(final.messages.filter(m => m.role === 'assistant').length).toBe(0)
  expect(final.activeVersionByGroup?.['grp-z']).toBeUndefined()
})
```

Run: `cd packages/desktop && corepack pnpm test session-store` — expect all new tests FAIL.

- [ ] **Step 4: Implement SessionStore changes**

`appendAssistantOnly` — extend signature with `versionGroupId?: string; versionIndex?: number`. In body: if versionGroupId provided, set those fields on the new ChatMessage. Then mutate `session.activeVersionByGroup` (create if missing): `activeVersionByGroup[versionGroupId] = versionIndex`. Initialize `session.activeVersionByGroup ??= {}` defensively.

Add `setActiveVersion` method:
```ts
setActiveVersion(input: ({id; scope:'scratch'}|{id; scope:'book'; bookRoot}) & {
  versionGroupId: string; versionIndex: number
}): void {
  assertValidSessionId(input.id)
  const session = this.requireRead(this.locFrom(input))
  const exists = session.messages.some(m => m.versionGroupId === input.versionGroupId && m.versionIndex === input.versionIndex)
  if (!exists) throw new Error(`No message in group ${input.versionGroupId} with index ${input.versionIndex}`)
  session.activeVersionByGroup ??= {}
  session.activeVersionByGroup[input.versionGroupId] = input.versionIndex
  session.updatedAt = nowIso()
  this.writeBack(this.locFrom(input), session)
}
```

Modify `dropMessagesAfter` — after computing dropped + filtering messages/events, clean up activeVersionByGroup:
```ts
// After session.messages = session.messages.slice(0, keepUpTo)
if (session.activeVersionByGroup) {
  const remainingGroupIds = new Set(
    session.messages.map(m => m.versionGroupId).filter((g): g is string => !!g)
  )
  for (const gid of Object.keys(session.activeVersionByGroup)) {
    if (!remainingGroupIds.has(gid)) delete session.activeVersionByGroup[gid]
  }
}
```

Run: `cd packages/desktop && corepack pnpm test session-store` — all PASS.

- [ ] **Step 5: Write failing tests for session-handlers versioning**

Add to packages/desktop/main/ipc/session-handlers.test.ts:

```ts
it('regenerate-last first time creates a group with prior assistant as v0 and new as v1', async () => {
  const ref = await handlers.createScratch({})
  await handlers.appendMessage({ sessionId: ref.id, text: 'user input' })
  // capture initial state
  const sessionBefore = await handlers.read({ id: ref.id })
  const oldAssistant = sessionBefore.messages.find(m => m.role === 'assistant')!
  expect(oldAssistant.versionGroupId).toBeUndefined()
  
  // mock LLM for the regenerate to return a different reply
  pipelineHost.buildLLMClient = () => ({
    chat: async () => ({ content: 'regenerated reply', tokens: { prompt: 5, completion: 5 } }),
  }) as never
  
  await handlers.regenerateLast({ sessionId: ref.id })
  const sessionAfter = await handlers.read({ id: ref.id })
  const assistants = sessionAfter.messages.filter(m => m.role === 'assistant')
  expect(assistants.length).toBe(2)
  expect(assistants[0]!.versionGroupId).toBeDefined()
  expect(assistants[0]!.versionGroupId).toBe(assistants[1]!.versionGroupId)
  expect(assistants[0]!.versionIndex).toBe(0)
  expect(assistants[1]!.versionIndex).toBe(1)
  expect(sessionAfter.activeVersionByGroup?.[assistants[0]!.versionGroupId!]).toBe(1)
})

it('set-active-version IPC mutates active + broadcasts session-updated', async () => {
  const ref = await handlers.createScratch({})
  await handlers.appendMessage({ sessionId: ref.id, text: 'hi' })
  pipelineHost.buildLLMClient = () => ({
    chat: async () => ({ content: 'regen', tokens: { prompt: 3, completion: 3 } }),
  }) as never
  await handlers.regenerateLast({ sessionId: ref.id })
  const session = await handlers.read({ id: ref.id })
  const grp = session.messages.find(m => m.versionGroupId)!.versionGroupId!
  
  broadcast.mockClear()
  await handlers.setActiveVersion({ sessionId: ref.id, versionGroupId: grp, versionIndex: 0 })
  expect(broadcast).toHaveBeenCalledWith('event:session-updated', expect.objectContaining({ id: ref.id }))
  const updated = await handlers.read({ id: ref.id })
  expect(updated.activeVersionByGroup?.[grp]).toBe(0)
})

it('appendMessage and regenerate-last use ACTIVE version content for multi-turn LLM context', async () => {
  const ref = await handlers.createScratch({})
  await handlers.appendMessage({ sessionId: ref.id, text: 'first user' })
  pipelineHost.buildLLMClient = () => ({
    chat: async () => ({ content: 'second-assistant-v2', tokens: { prompt: 1, completion: 1 } }),
  }) as never
  await handlers.regenerateLast({ sessionId: ref.id })  // creates group; active=1
  const session1 = await handlers.read({ id: ref.id })
  const grp = session1.messages.find(m => m.versionGroupId)!.versionGroupId!
  // Switch active back to v0
  await handlers.setActiveVersion({ sessionId: ref.id, versionGroupId: grp, versionIndex: 0 })
  
  // Now send a new turn — LLM should see v0 as the assistant context, not v1
  let capturedMessages: { role: string; content: string }[] | null = null
  pipelineHost.buildLLMClient = () => ({
    chat: async (req: { messages: { role: string; content: string }[] }) => {
      capturedMessages = req.messages
      return { content: 'third', tokens: { prompt: 1, completion: 1 } }
    },
  }) as never
  await handlers.appendMessage({ sessionId: ref.id, text: 'second user' })
  
  expect(capturedMessages).not.toBeNull()
  // Find the assistant message in captured — should be the V0 content (first appendMessage's reply), NOT 'second-assistant-v2'
  const assistantInLlm = capturedMessages!.find(m => m.role === 'assistant')
  expect(assistantInLlm).toBeDefined()
  expect(assistantInLlm!.content).not.toBe('second-assistant-v2')
})
```

Run: `cd packages/desktop && corepack pnpm test session-handlers` — expect all 3 new tests FAIL.

- [ ] **Step 6: Implement session-handlers versioning**

Add helper at module scope (before SessionHandlers class):

```ts
function activeMessages(session: Session): ChatMessage[] {
  const active = session.activeVersionByGroup ?? {}
  return session.messages.filter(m =>
    !m.versionGroupId || m.versionIndex === active[m.versionGroupId]
  )
}
```

Modify `regenerateLast`:
- Compute `visible = activeMessages(session)`
- Find last visible assistant from `visible` (not raw session.messages)
- Determine groupId: 
  - If `lastAssistant.versionGroupId` exists, use it
  - Else: create a new group: `newGroupId = genId('grp')`. The OLD message needs to be tagged. Do this via a small store helper or inline mutate-and-write. Easiest: extend `SessionStore.appendAssistantOnly` is not the right place. Either:
    - Add `SessionStore.tagMessageGroup(input, messageId, versionGroupId, versionIndex)` method
    - OR inline read/mutate/write in the handler (simpler, only 4 lines)
  - For minimal store surface: inline mutate in handler:
    ```ts
    if (!lastAssistant.versionGroupId) {
      // Tag old assistant as group v0
      const sessionForTag = this.deps.store.read(locBase)!
      const oldMsg = sessionForTag.messages.find(m => m.id === lastAssistant.id)!
      oldMsg.versionGroupId = genId('grp')
      oldMsg.versionIndex = 0
      // Write back via... no public method. Add SessionStore.tagMessageGroup() — cleaner.
    }
    ```
  - DECISION: add `SessionStore.tagMessageGroup(input, messageId, versionGroupId, versionIndex)` method to avoid duplicating writeBack logic in handler. Update Task 1 file list.
- Compute newIndex = (max existing index in group) + 1; if no existing, newIndex = 1 (since old=0)
- Build LLM history using activeMessages(session) mapped to {role, content}
- Call llm.chat
- appendAssistantOnly with the group + newIndex
- Broadcast event:session-updated, return { assistantMsg }

Add `setActiveVersion` IPC handler:
```ts
async setActiveVersion(input: IpcRequest['session:set-active-version']): Promise<SessionRef> {
  const session = this.readEither(input.sessionId)
  if (!session) throw new Error(`Session not found: ${input.sessionId}`)
  const locBase = session.scope === 'scratch'
    ? { id: session.id, scope: 'scratch' as const }
    : { id: session.id, scope: 'book' as const, bookRoot: this.requireBookRoot() }
  this.deps.store.setActiveVersion({
    ...locBase, versionGroupId: input.versionGroupId, versionIndex: input.versionIndex,
  })
  const updated = this.readEither(session.id)!
  const ref = this.toRef(updated)
  this.deps.broadcast('event:session-updated', { id: session.id, ref })
  return ref
}
```

Register in wireSessionHandlers:
```ts
ipcMain.handle('session:set-active-version', (_e, input) => h.setActiveVersion(input))
```

Modify `appendMessage` and `editAndResend` LLM history construction to use `activeMessages(refreshed)` instead of `refreshed.messages`. One-line change in each (the `.map((m) => ({role, content}))` chain).

Run: `cd packages/desktop && corepack pnpm test` — full suite PASS.

- [ ] **Step 7: typecheck clean**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

- [ ] **Step 8: Commit**

```bash
git add packages/desktop/shared/session.ts \
  packages/desktop/shared/ipc-contract.ts \
  packages/desktop/preload/index.ts \
  packages/desktop/renderer/src/types/global.d.ts \
  packages/desktop/main/sessions/session-store.ts \
  packages/desktop/main/sessions/session-store.test.ts \
  packages/desktop/main/ipc/session-handlers.ts \
  packages/desktop/main/ipc/session-handlers.test.ts

git commit -m "feat(desktop): chat message versioning — schema + IPCs + active version tracking (P2-2 ext)"
```

---

### Task 2: Frontend — hook + Message navigator + wires

**Files:**
- `packages/desktop/renderer/src/hooks/use-session.ts` AMEND
- `packages/desktop/renderer/src/hooks/use-session.test.ts` AMEND (+2 it blocks)
- `packages/desktop/renderer/src/components/canvas/Thread.tsx` AMEND
- `packages/desktop/renderer/src/components/canvas/Message.tsx` AMEND
- `packages/desktop/renderer/src/components/canvas/MessageActions.tsx` AMEND
- `packages/desktop/renderer/src/components/canvas/CanvasView.tsx` AMEND
- `packages/desktop/renderer/src/styles/globals.css` AMEND

- [ ] **Step 1: Extend useSession**

Add `setActiveVersion` method following the rewindTo pattern (no sending=true, just IPC + error handling). Update `UseSessionResult` interface.

Update `visibleSession` derivation to ALSO filter through activeVersionByGroup:
```ts
const visibleSession = useMemo(() => {
  if (!session) return null
  const active = session.activeVersionByGroup ?? {}
  let messages = session.messages.filter(m => !m.versionGroupId || m.versionIndex === active[m.versionGroupId])
  if (pendingReplaceIds.size > 0) {
    messages = messages.filter(m => !pendingReplaceIds.has(m.id))
  }
  return { ...session, messages }
}, [session, pendingReplaceIds])
```

Add derived helper to result:
```ts
messageGroups: Map<string, ChatMessage[]>  // groupId → all messages in that group from session.messages (unfiltered)
```

Computed in a useMemo:
```ts
const messageGroups = useMemo(() => {
  const map = new Map<string, ChatMessage[]>()
  if (!session) return map
  for (const m of session.messages) {
    if (m.versionGroupId) {
      const arr = map.get(m.versionGroupId) ?? []
      arr.push(m)
      map.set(m.versionGroupId, arr)
    }
  }
  // sort each group by versionIndex asc
  for (const [k, arr] of map) {
    arr.sort((a, b) => (a.versionIndex ?? 0) - (b.versionIndex ?? 0))
  }
  return map
}, [session])
```

Add to return: `setActiveVersion`, `messageGroups`.

- [ ] **Step 2: Add useSession tests**

```ts
it('setActiveVersion calls IPC', async () => {
  /* mock setActiveVersion IPC; renderHook; act; assert IPC called */
})

it('visibleSession filters non-active group members + messageGroups exposes raw groups', async () => {
  // setup session with 2 assistant versions in same group, active=1
  // assert visibleSession.messages contains only the active one
  // assert messageGroups.get(groupId) returns both
})
```

- [ ] **Step 3: Thread + Message + MessageActions wires**

Thread: extend props with `messageGroups: Map<string, ChatMessage[]>` and `onSetActiveVersion: (groupId, idx) => Promise<void> | void`. Pass to each Message.

Message: when `msg.versionGroupId` is set, compute nav info from messageGroups:
```ts
const group = msg.versionGroupId ? messageGroups.get(msg.versionGroupId) : undefined
const groupSize = group?.length ?? 1
const currentIndex = msg.versionIndex ?? 0
const onPrev = groupSize > 1 && currentIndex > 0
  ? () => onSetActiveVersion?.(msg.versionGroupId!, currentIndex - 1)
  : undefined
const onNext = groupSize > 1 && currentIndex < groupSize - 1
  ? () => onSetActiveVersion?.(msg.versionGroupId!, currentIndex + 1)
  : undefined
```

Pass to MessageActions: `versionNav={ groupSize > 1 ? { groupSize, currentIndex, onPrev, onNext } : undefined }`.

MessageActions: when versionNav given, render:
```tsx
{versionNav && (
  <span className="msg-version-nav">
    <button onClick={versionNav.onPrev} disabled={!versionNav.onPrev}>‹</button>
    <span>{versionNav.currentIndex + 1}/{versionNav.groupSize}</span>
    <button onClick={versionNav.onNext} disabled={!versionNav.onNext}>›</button>
  </span>
)}
```

CanvasView: pass `messageGroups={sessionState.messageGroups}` + `onSetActiveVersion={(g, i) => sessionState.setActiveVersion(g, i)}` to Thread.

- [ ] **Step 4: Add CSS for .msg-version-nav**

```css
.msg-version-nav{
  display:inline-flex;align-items:center;gap:4px;
  margin-left:8px;
  color:var(--text-3);
  font:400 11px var(--font-sans);
}
.msg-version-nav button{
  width:18px;height:18px;border:none;background:transparent;color:var(--text-3);
  display:flex;align-items:center;justify-content:center;
  border-radius:var(--r-sm);font-size:13px;line-height:1;
}
.msg-version-nav button:hover:not(:disabled){background:var(--surface-hover);color:var(--text-1)}
.msg-version-nav button:disabled{opacity:.35;cursor:not-allowed}
```

- [ ] **Step 5: typecheck + full suite**

```bash
corepack pnpm -r --filter @muses/desktop typecheck
cd packages/desktop && corepack pnpm test
```

Target: ~99-100 tests pass.

- [ ] **Step 6: Commit**

```bash
git add packages/desktop/renderer/src/hooks/use-session.ts \
  packages/desktop/renderer/src/hooks/use-session.test.ts \
  packages/desktop/renderer/src/components/canvas/Thread.tsx \
  packages/desktop/renderer/src/components/canvas/Message.tsx \
  packages/desktop/renderer/src/components/canvas/MessageActions.tsx \
  packages/desktop/renderer/src/components/canvas/CanvasView.tsx \
  packages/desktop/renderer/src/styles/globals.css

git commit -m "feat(desktop): < N/M > version navigator on assistant messages (P2-2 ext)"
```

---

## Verification

- `corepack pnpm check` clean
- `pnpm dev`, test fixture seeded, manual smoke per spec section "Smoke (manual)"
- After: ready for P2-2 final dual review

## Out of scope (see spec)

Branching conversations, per-version metadata/timestamps, garbage collection, model attribution, inline streaming.
