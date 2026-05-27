# P5-6 (residual) · Slash /clear + session:clear-messages — Sub-project Design

> **Status**: brainstormed 2026-05-28. Sub-project of the P5 phase.
> **Parent spec**: [docs/superpowers/specs/2026-05-26-p5-pi-ai-phase-design.md](2026-05-26-p5-pi-ai-phase-design.md)
> **Predecessor (delivered)**: P5-6 partial ship (commit `09eef91` — Composer Model + Reasoning popovers + per-message override), `reasoningLevel` 3→4 enum (already at `session.ts:13` 4-arch).
> **Worktree target**: branched off `feat/gui-rewrite`; independent of P5-3 / P5-4 in flight; can merge anytime.

---

## §1 Context

Master spec P5-6 scope: Composer popovers + per-message override + **Slash 3** (`/clear`, `/retry`, `/rewind` wired to session ops) + 2 new IPC channels (`session:clear-messages`, `session:rewind`).

What already shipped (commit `09eef91`):

- Composer Model popover (flat enabled providers × models)
- Composer Reasoning popover (4-enum `minimal / low / medium / high`)
- `ChatMessage.metadata.{modelOverride, reasoningLevel}` written + read in session-handlers chat path
- `respondedModel` populated on assistant messages (sibling commit `a7195ce`)

What is **still open** at brainstorm time and was reassessed:

- **`/rewind` slash command** — **dropped from scope.** MessageActions.tsx already exposes a rewind button on every message (`IconRewind` + `onRewind` callback, "回退到此处" tooltip) wired through `useSession.rewindTo(messageId)` → `session:rewind-to` IPC. A slash equivalent would duplicate the UI.
- **`/retry` slash command** — **dropped from scope.** Same reasoning: MessageActions.tsx has `IconRetry` + `onRetry` (title "重试（原模型）") wired through `useSession.retryAssistant(...)`. Slash duplication is unwanted.
- **`session:rewind` new IPC** — **dropped.** No /rewind slash means no need for this channel. `session:rewind-to` (delete-from-message-id) remains the canonical rewind interface; semantically distinct from a "pop last pair" operation that nothing in the UI now calls for.
- **13 placeholder slash commands** (`/expand`, `/rephrase`, `/shorten`, `/critique`, `/rhythm`, `/style`, `/character`, `/structure`, `/reasoning`, `/new`, `/search`, `/import`, `/export`) — **hidden entirely** from `SLASH_COMMANDS` constant in Composer.tsx. Not rendered, not selectable, not "coming soon".

**Final residual P5-6 scope**:

1. `SLASH_COMMANDS` (Composer.tsx) reduced from 16 entries to **1**: only `{ cat: 'chat', cmd: 'clear', desc: '清空当前会话' }`.
2. New IPC channel `session:clear-messages` with handler that empties `session.messages` and broadcasts `event:session-updated`.
3. session-store gets a `clearMessages(sessionId)` API.
4. Composer's `onSend` chat path detects `/clear` prefix on submission and routes to the clear IPC instead of `session:append-message`.
5. Tests cover: clear-messages handler, slash-prefix routing in Composer, SlashMenu rendering only the one item.

Total file churn: ~7 files M. Smallest P5 sub-project to date.

---

## §2 UX / UI specification

### §2.1 SlashMenu after the reduction

Triggered by `/` in the empty composer (current behavior preserved):

```
┌──────────────────────────────────┐
│ / 触发  ↑↓ 导航  ↵ 选择          │
├──────────────────────────────────┤
│ All (1)   Chat (1)                │
├──────────────────────────────────┤
│ ▣ Chat                            │
│   /clear  清空当前会话            │
└──────────────────────────────────┘
```

- Only `/clear` shows.
- "All" tab count = 1; "Chat" category count = 1; other category buttons (Compose / Analyze / Project) hide (filtered out by existing `disabled={c.count === 0 && c.id !== 'all'}` logic — they auto-hide because count is 0).
- Keyboard: typing `/c` narrows to 1 match; `↵` selects; selected command fills textarea as `/clear `.

### §2.2 Dispatch flow (Select → Enter)

Selection behavior unchanged from current `selectCmd` in Composer.tsx:175 — fills textarea with `/clear ` (trailing space) and closes menu. **Does not auto-execute.**

User presses Enter to send. `handleSend` (Composer.tsx:182) gains a single new check at the start:

```ts
const handleSend = async () => {
  const trimmed = text.trim()
  if (!trimmed || sending || !hasActiveProvider) return

  // P5-6 residual: detect /clear slash command before normal send
  if (trimmed === '/clear') {
    setText('')
    setSlashOpen(false)
    try {
      await onClearMessages()   // new prop from parent
    } catch {
      setText(trimmed)          // restore on failure
    }
    return
  }

  // ... existing path
}
```

`onClearMessages` is a new prop on `ComposerProps`, threaded from the canvas root where session id is in scope.

### §2.3 Confirm modal?

**No.** Slash commands are deliberate (user typed `/clear` + Enter). A confirm dialog would interrupt the keyboard flow. The "回退到此处" message-action button also has no confirm — consistent.

If a user clears by accident, the next chat message creates new history; the prior history is lost (mirrors `session.messages = []` semantics). This is acceptable for now; an undo affordance would be P6+ polish.

### §2.4 What happens to events / pipeline state

`session:clear-messages` only clears the `messages` array on the Session JSON. It does **not** touch:

- `SessionEvent[] events` — preserved (log / audit trail intact)
- `activeVersionByGroup` — preserved (no-op since groups no longer have referent messages, gets reaped on next session save)
- `title`, `createdAt`, `pinned`, `systemPromptKey` — preserved
- `updatedAt` — updated to now
- UI state (open tabs, editor tabs, sidebar selection) — untouched

The session continues to exist; only its conversation history goes blank.

### §2.5 Out of scope

- Slash command catalog UI (the dropped 13 commands stay dropped, not "coming soon" placeholders)
- `/retry` / `/rewind` slash variants
- `session:rewind` new IPC (the existing `session:rewind-to` covers all UI-driven rewind needs)
- Confirm modal / undo affordance for /clear
- Multi-session clear (e.g. "clear all sessions in scope") — not in master spec
- Persisting the `/` literal in history (textarea state)

---

## §3 IPC + handler design

### §3.1 New IPC channel

```ts
// packages/desktop/shared/ipc-contract.ts
'session:clear-messages':   { sessionId: string }     // request
'session:clear-messages':   SessionRef                 // response (lightweight ref)
```

Returning `SessionRef` (not full `Session`) — the renderer's `useSession` listens on `event:session-updated` for full reload anyway; the response is just an ack with the updated timestamp.

### §3.2 session-handlers handler

```ts
// packages/desktop/main/ipc/session-handlers.ts
async clearMessages(input: IpcRequest['session:clear-messages']): Promise<SessionRef> {
  const { sessionId } = input
  const ref = store.clearMessages(sessionId)
  // broadcasts event:session-updated with empty-messages payload
  emitSessionUpdated(store, broadcast, sessionId, sessionRef.scope, sessionRef.bookRoot)
  return ref
}

// wireup at handler init:
ipcMain.handle('session:clear-messages',
  (_e, input: IpcRequest['session:clear-messages']) => handlers.clearMessages(input))
```

The `store.clearMessages` API delegates to session-store; the broadcast `emitSessionUpdated` is the same shared helper that other mutations use (already pattern-established in P5-3 chat handler / rewind-to / append).

### §3.3 session-store API

```ts
// packages/desktop/main/sessions/session-store.ts

clearMessages(sessionId: string): SessionRef {
  const session = this.load(sessionId)   // throw if missing — caller's bug
  session.messages = []
  session.activeVersionByGroup = {}     // any version-group state becomes moot
  session.updatedAt = nowIso()
  this.save(session)
  return this.toRef(session)
}
```

- Throws if session not found (consistent with existing `appendMessages` / `rewindTo` contracts in session-store).
- `messages = []` is a hard truncate (no soft-delete, no trash bin).
- `activeVersionByGroup` reset because all groupIds had pointers into the now-deleted messages; leaving stale pointers would be benign but cleaning is cheaper.
- `updatedAt` bumped so sidebar tab list re-sorts.

### §3.4 Preload binding

```ts
// packages/desktop/preload/index.ts (inside session block)
clearMessages: (sessionId: string): Promise<IpcResponse['session:clear-messages']> =>
  ipcRenderer.invoke('session:clear-messages', { sessionId } satisfies IpcRequest['session:clear-messages']),
```

And the renderer types in `global.d.ts`:

```ts
clearMessages: (sessionId: string) => Promise<IpcResponse['session:clear-messages']>
```

### §3.5 Renderer hook

```ts
// packages/desktop/renderer/src/hooks/use-session.ts (or wherever onSend lives)

const clearMessages = useCallback(async () => {
  if (!sessionId) return
  await window.muses?.session.clearMessages(sessionId)
  // event:session-updated will arrive; useSession re-renders from updated session JSON
}, [sessionId])

// expose `clearMessages` from useSession() return shape
```

The canvas root passes `clearMessages` into Composer as `onClearMessages` prop (§2.2).

---

## §4 Schema deltas

### §4.1 `SLASH_COMMANDS` (Composer.tsx) — 16 → 1

```ts
// before
const SLASH_COMMANDS: SlashCommand[] = [
  { cat: 'compose', cmd: 'expand',    desc: '扩写段落，增加细节' },
  // ... 15 more
]

// after
const SLASH_COMMANDS: SlashCommand[] = [
  { cat: 'chat', cmd: 'clear', desc: '清空当前会话' },
]
```

The `SLASH_CATEGORIES` import (used for category nav rendering in SlashMenu) can stay; categories with zero count auto-hide via the existing `disabled` logic in SlashMenu.tsx:86. No SlashMenu.tsx code change required for the visual reduction.

### §4.2 `ComposerProps` adds `onClearMessages`

```ts
export interface ComposerProps {
  // existing fields preserved
  onSend: (text: string, metadata?: ChatMessageMetadata) => Promise<void>
  // ... rest preserved
  // P5-6 residual: new prop
  onClearMessages: () => Promise<void>
}
```

Not optional — `onClearMessages` always provided by the canvas root.

### §4.3 IPC contract additions

Already covered in §3.1.

### §4.4 No `ChatMessage` / `Session` schema change

The clear operation is a state mutation, not a schema change. Session JSON shape unchanged.

---

## §5 File-level change list

```
M  packages/desktop/shared/ipc-contract.ts                                   +2 lines (request + response)
M  packages/desktop/main/sessions/session-store.ts                           +clearMessages method
M  packages/desktop/main/sessions/session-store.test.ts                      +clearMessages tests
M  packages/desktop/main/ipc/session-handlers.ts                             +clearMessages handler + wireup
M  packages/desktop/main/ipc/session-handlers.test.ts                        +handler tests + event:session-updated emission
M  packages/desktop/preload/index.ts                                         +clearMessages binding
M  packages/desktop/renderer/src/types/global.d.ts                           +typedef
M  packages/desktop/renderer/src/hooks/use-session.ts                        +clearMessages callback + expose in return
M  packages/desktop/renderer/src/hooks/use-session.test.ts                   +clearMessages tests
M  packages/desktop/renderer/src/components/canvas/Composer.tsx              SLASH_COMMANDS 16→1 + handleSend /clear check + onClearMessages prop
M  packages/desktop/renderer/src/components/canvas/Composer.test.tsx         +/clear dispatches; non-slash text falls through
M  packages/desktop/renderer/src/components/canvas/CanvasView.tsx (or root)  thread clearMessages from useSession into Composer
```

Total: ~12 files M, no A, no D. Small atomic sub-project.

---

## §6 Testing strategy

### §6.1 Unit tests

| File | Key assertions |
|---|---|
| `session-store.test.ts` | `clearMessages(id)` empties messages array; `activeVersionByGroup` resets to `{}`; events array preserved; `updatedAt` bumped; throws if session not found. |
| `session-handlers.test.ts` | Calling the `session:clear-messages` handler returns a SessionRef with the new `updatedAt`; emits `event:session-updated` exactly once; the broadcast payload has empty `messages: []`. |
| `use-session.test.ts` | `clearMessages()` invokes preload; subsequent `event:session-updated` updates local state with empty messages array. |
| `Composer.test.tsx` | (1) Typing `/clear` + Enter calls `onClearMessages`, does **not** call `onSend`. (2) Typing `/clear extra text` + Enter calls `onSend` normally (not exactly `/clear`, no clear). (3) SlashMenu shows exactly 1 item; only `chat` category is non-disabled. |
| `Composer.slash.test.tsx` (new or merged) | Typing `/c` narrows to single match; `↵` fills textarea with `/clear ` (with trailing space) and closes menu; pressing Enter fires `onClearMessages`. |

### §6.2 Integration test

`session-clear-messages.integration.test.ts` (new, optional / merged into session-handlers.test.ts):

- Seed session with 6 messages (alternating user / assistant).
- Call `session:clear-messages` via mock ipcMain.
- Assert session JSON on disk has `messages: []`, events preserved, updatedAt bumped.
- Assert one `event:session-updated` broadcast with messageCount=0.

### §6.3 User smoke

- Open scratch session with existing chat.
- Type `/` → SlashMenu shows only `/clear  清空当前会话`.
- Select via ↓ + ↵ → textarea fills with `/clear ` and trailing space.
- Press Enter → messages clear visibly; transcript becomes empty; tab strip title preserved; events division still shows previous llm-call rows (logs preserved).

### §6.4 Not tested

- Race between clear and concurrent append-message (per-session write lock in session-store handles serialization).
- Mid-clear app crash (no transactional guarantee needed — clear is one disk write, atomic at the filesystem level on the supported platforms).
- Undo (out of scope).

---

## §7 Internal commit sequence

| # | Title | Δ | Hard-block by |
|---|---|---|---|
| **T1** | IPC contract + session-store API | ipc-contract.ts +2 lines · session-store.ts clearMessages method · session-store.test.ts | — |
| **T2** | session-handlers handler + broadcast | session-handlers.ts handler + wireup · session-handlers.test.ts | T1 |
| **T3** | preload + global.d.ts + use-session hook | preload/index.ts · global.d.ts · use-session.ts callback · use-session.test.ts | T2 |
| **T4** | Composer SLASH_COMMANDS reduce + /clear dispatch | Composer.tsx SLASH_COMMANDS to 1 entry · handleSend prefix check · onClearMessages prop · CanvasView wires through · Composer.test.tsx | T3 |

Hard dependencies:

- T2 blocks on T1 (handler reads store API)
- T3 blocks on T2 (preload exposes IPC channel that needs handler)
- T4 blocks on T3 (Composer prop reaches into useSession hook)

Ship completion:

- All 4 commits land
- `pnpm test` green
- User smoke (§6.3) passes
- `git grep "expand\|rephrase\|shorten\|critique\|rhythm"` in Composer.tsx returns 0 hits (verifies SLASH_COMMANDS reduction)

---

## §8 Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| 1 | User confused by silent clear (no undo, no confirm) | Low | Mirrors current message-level rewind UX (no confirm there either). Future polish if user feedback warrants. |
| 2 | Concurrent stream + clear race (clear while assistant streaming) | Medium | session-store's per-session lock serializes; handler completes after current stream's `finalizePendingAssistant`. T2 test covers ordering. |
| 3 | `activeVersionByGroup` reset to `{}` may surprise version-group consumers expecting partial state | Low | All groupIds referred to messages that no longer exist; leaving them would dangle. Reset is correct. |
| 4 | `/clear extra` is ambiguous — does the user expect "clear with confirmation reason"? | Low | Spec defines: only literal `/clear` (trimmed equals) triggers; `/clear anything-else` sends normally. Composer.test asserts both branches. |
| 5 | 13 dropped slash placeholders may reappear via future polish PRs that forget the deletion | Low | T4 ship checklist includes `git grep` verification (see §7). Worker enforces. |
| 6 | TranscriptDivision shows logs of cleared session — user expects "everything gone" | Low | Spec is explicit (§2.4): logs preserved. Logs are audit trail. UI could later add a "clear logs too" affordance; not in scope. |
| 7 | session:clear-messages on currently-active session leaves stale assistant pending-streaming UI | Medium | Stream in flight should be aborted first by the user (P5-3 stop button). If clear lands during stream, P3-2-1 cancel-unification's mid-stream abort path handles it (`activeStreams.delete(sessionId)` in finalize). T2 covers this race. |

---

## §9 Out of scope (final)

- `/retry` slash command (UI button exists)
- `/rewind` slash command (UI button exists)
- `session:rewind` new IPC (no consumer)
- 13 placeholder commands (`/expand`, `/rephrase`, etc — fully removed, not "coming soon")
- Confirm modal / undo for `/clear`
- Multi-session clear ("clear all sessions in this book")
- Clearing events / logs alongside messages
- Slash command catalog / help screen / discoverability beyond the existing menu
- User-defined slash macros / aliases

---

## §10 Next steps

After this spec is reviewed + committed (later, post P5-3 ship per user request to hold spec in working tree):

1. Open P5-6-residual worktree branching from `feat/gui-rewrite` tip.
2. Invoke writing-plans skill to produce the implementation plan: 4 tasks (T1–T4) with verbatim diffs per task.
3. Worker ships sequentially per the dependency chain.
4. Dual review (Codex + Opus) per CLAUDE.md routing rule.
5. Merge back to `feat/gui-rewrite`.
6. Subsequent: P5-5 (OAuth) — see separate spec at `docs/superpowers/specs/2026-05-28-p5-5-oauth-design.md`.
