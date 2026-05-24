# Parnassus GUI 实用化 Roadmap · Design Spec

> **Status**: brainstormed 2026-05-24, awaiting user review.
> **Branch target**: `feat/gui-rewrite` (continues from Parnassus P1).
> **Scope kind**: roadmap-only spec. Each phase below gets its own follow-up spec + plan when work begins. This document defines what's in/out, how phases sequence, and the key cross-phase decisions.

---

## Context

Parnassus P1 shipped 2026-05-24 with a working full-pipeline run (begin-chapter button → orchestrated plan/compose/write/extract/reconcile/audit/revise-gate/approve → chapter on disk). But large parts of the shell are still demo: tab strip is local state with no session backing, sidebar workspaces read mock data, FolderSessionItem has no onClick, composer chat runs against MockSubagentClient instead of the active provider, right-sidebar divisions read mock data, slash menu does nothing, etc.

**The goal of this roadmap:** push Parnassus from "P1 + a lot of demo skin" to "a writer can sit down, open a book, chat with the LLM about their book, switch sessions, see real files in the right sidebar — all persisted across restart — without needing to switch to Cursor or Claude Code." This is the "Cursor-replacement" bar for Muses.

The cost-benefit case for doing this as a roadmap-first exercise instead of jumping into implementation: the scope is too large for a single spec/plan (would span 40+ tasks across storage / IPC / hooks / 10+ components). Decomposing into 3 functional-slice phases (chat → book navigation → necessary popovers) plus a P0 hotfix gives each phase a clean ship-able outcome and lets us validate the storage shape from P2 before P3/P4 build on it.

---

## Goals & non-goals

**Goals — the "Cursor-replacement" bar (5 acceptance gates):**

1. Multi-turn conversation with the LLM about the book in the canvas; session survives app restart.
2. Tab strip in title bar = real independent sessions; clicking a tab swaps the canvas content.
3. Left-sidebar 书籍 section lists actual books from disk; clicking a workspace session enters that session.
4. Right-sidebar Files / Editor show the current book's real `.swarm/chapters/` tree + real chapter text; clicking a file in Files opens it in Editor.
5. Composer's essential popovers (Model selector / Reasoning level / basic Slash) actually change routing or trigger actions, not display-only.

**Non-goals (deferred to P5+, explicit "out" list at end of doc):**

- 市场雷达 / 环境诊断 / 题材 / 文风 / 导入 (sidebar nav items — user has reference designs, future P5+)
- 右侧栏 Muses / 文风审校 sub-tabs (Inkos 迁移设计, P5+)
- DiffDivision real (needs git-style diff engine + Editor write-mode, separate effort)
- Multi-book parallel open (current BookManager is singleton)
- Approval-gate UIs for plan / book-bible / chapter-proposal (P3+ separate line)
- Auditor report viewer (7th right-sidebar division — P3+ separate)
- Recursive revise (more than one revise pass per run — P3+ separate)
- Permissions / MCP / Skills popovers behavior wiring (display-only until platform substrate matures)
- `MusesPipelinePopover` real data (mock progress/output/source — optional P4 extension, not committed)
- Underlying SDK swap (pi-ai integration) — handled inside P2 implementation, not a separate phase

---

## P0 Hotfix — wireBookHandlers wiring

**Problem:** [packages/desktop/main/ipc/book-handlers.ts:9](packages/desktop/main/ipc/book-handlers.ts) exports `wireBookHandlers()` but [packages/desktop/main/index.ts:76-86](packages/desktop/main/index.ts) never calls it. Effect: every `book:list-recent` / `book:open` / `book:create` / `book:get-current` / `book:close` IPC silently fails with "No handler registered". User-visible consequences:

- BookPickerModal's recent-books list is always empty (no `book:list-recent` response).
- "打开其他文件夹..." button picks a folder successfully (dialog handler is wired) but the subsequent `book:open(path)` fails → button appears "broken" (the user's "用不了" complaint from screenshot 1).
- NewBookWizard creates `<path>/.swarm/book.json` on disk via dialog + create-wizard front end, but `book:create` IPC's response never lands → wizard appears to hang or error.
- `useBook.current` always null → CanvasView permanently shows `NoBookEmptyState`.

**Fix:** add `wireBookHandlers()` call in `main/index.ts` after `wireDialogHandlers()` (single line). Add an e2e smoke test under `packages/desktop/main/` that asserts the channel exists.

**Scope:** ~5 lines of code + one smoke test. Independent commit (Sub-project K). Does **not** depend on anything below; can land before P2 starts.

---

## Audit table (current GUI state)

Legend: 🟥 pure mock, no real wiring · 🟧 partially real (data layer wired but UI inert, or path-resolution bug) · 🟩 real and complete · 🟦 blocked by P0.

### Title bar (`AppTitleBar`)

| Element | State | Target | Phase |
|---|---|---|---|
| Sidebar toggle (⌘B) | 🟩 | keep | — |
| Search button → opens GlobalSearchModal | 🟩 (modal opens; contents mock) | modal contents real | P4 |
| `SessionTabStrip` tab list | 🟥 `useTabs` is local React state only | tabs = real session references | **P2** |
| Tab `+` add | 🟥 pushes to local array | `session:create` IPC → new session + new tab | **P2** |
| Tab `×` close | 🟥 splice local array | close tab; session preserved on disk; optional "delete session" affordance | **P2** |
| Tab switch | 🟥 only flips `activeId`; canvas unchanged | switching tab swaps canvas thread/composer to that session's content | **P2** |
| Provider badge | 🟩 | keep | — |
| Minimize / Maximize / Close | 🟩 | keep | — |

### Left sidebar (`SidebarContent`)

| Element | State | Target | Phase |
|---|---|---|---|
| Parnassus logo | 🟩 static | keep | — |
| "书籍" header action `+ 新建书籍` | 🟥 no onClick | open `BookPickerModal` on `new` tab | **P3** |
| `WorkspaceFolder` list | 🟥 reads `WORKSPACES` mock | render from `BookStore.listRecent()`; current book opens by default | **P3** |
| Workspace name header | 🟥 static | clicking switches active book (if not current) | **P3** |
| `FolderSessionItem` rows | 🟥 no onClick ([code](packages/desktop/renderer/src/components/sidebar/FolderSessionItem.tsx)) | clicking activates that session (and its tab) | **P3** |
| "+ 新建会话" inside workspace | 🟥 absent or no onClick | `session:create` scoped to that book + add tab | **P3** |
| "系统" → 题材 | 🟥 | "Coming soon" badge | P4 |
| "系统" → 模型配置 | 🟥 | opens `SettingsModal` | **P4** |
| "系统" → 日志 | 🟥 | toggles right-sidebar Logs division active | P4 |
| "工具" → 文风 / 导入 / 市场雷达 / 环境诊断 | 🟥 | "Coming soon" badge | P4 |

### Canvas (`CanvasView`)

| Element | State | Target | Phase |
|---|---|---|---|
| `NoBookEmptyState` (no-book branch) | 🟩 | keep | — |
| `Thread` message list | 🟥 reads `THREAD` mock | reads active session's `messages` | **P2** |
| `Composer` textarea | 🟩 wired | keep | — |
| `Composer` send → `chat:send` IPC | 🟧 IPC wired but routes to `MockSubagentClient` | routes to active provider via real SubagentClient (pi-ai may slot here) | **P2** |
| `CanvasUtilityBar` Pipeline popover toggle | 🟧 toggle works; popover contents mock | popover contents real (optional) | P4 ext |
| `CanvasUtilityBar` `BeginChapterButton` | 🟩 | keep | — |
| Multi-turn chat persistence | 🟥 not implemented | persisted; appended to session file; survives restart | **P2** |

### Right sidebar (`RightSidebar`)

| Element | State | Target | Phase |
|---|---|---|---|
| `RsIconStrip` (6 division switcher) | 🟩 | keep | — |
| `TranscriptDivision` | 🟥 reads `CHAT_PREVIEW` + `TRANSCRIPT_EVENTS` mock | reads active session's real event-level transcript (tool calls, latencies, etc.) | **P2** |
| `FilesDivision` | 🟧 calls `fs:list-files('.swarm/chapters')` with relative path (cwd-dependent, unreliable); flat list; no onClick | reads current book root; tree view; click opens in Editor | **P3** |
| `EditorDivision` | 🟧 hook exists (`useChapterText`); contents path-resolution unreliable | reads active chapter file from current book; read-only display | **P3** |
| `DiffDivision` | 🟥 mock | OUT (P5+) | OUT |
| `SessionHistoryDivision` | 🟥 mock; prototype mis-designed | **active session's plain message stream** (Thread-same data, no UI chrome) | **P2** |
| `LogsDivision` | 🟧 `useLogs` subscribes to `event:log` but initialized with `LOG_LINES` mock | drop mock init; keep event subscription | **P3** |
| Right-sidebar Muses / 文风审校 sub-tabs (in screenshot, absent in code) | ❓ | OUT (P5+ Inkos migration design) | OUT |

### Composer popovers

| Element | State | Target | Phase |
|---|---|---|---|
| `SlashMenu` (16 commands) | 🟥 selection types into textarea, no action | `/clear` `/retry` `/rewind` wire to session ops; rest "Coming soon" | **P4** |
| `ChipMenu` | 🟥 display | OUT | OUT |
| `Model` popover | 🟥 display | lists providers + per-message model override (writes to next-message metadata) | **P4** |
| `Reasoning` popover | 🟥 display | sets thinking level for next message (writes to next-message metadata) | **P4** |
| `Permissions` / `MCP` / `Skills` popovers | 🟥 display | OUT (display-only until platform substrate matures) | OUT |

### Global overlays

| Element | State | Target | Phase |
|---|---|---|---|
| `GlobalSearchModal` | 🟥 reads `SEARCH_RESULTS` mock | real search across sessions + messages + chapters of current book | **P4** |
| `MusesPipelinePopover` | 🟥 mock | optional P4 extension; not committed | P4 ext |
| `AddToDialoguePopup` | 🟧 partial (dispatches custom event for side chat) | injects quote into composer or new side chat | **P4** |
| `BookPickerModal` recent list + "打开其他文件夹..." | 🟦 P0-blocked | real once P0 lands | **P0** |
| `NewBookWizard` | 🟦 P0-blocked | real once P0 lands | **P0** |
| `SettingsModal` / `ProviderForm` | 🟩 | keep | — |
| `PipelineRunDrawer` | 🟩 | keep | — |

---

## Phase decomposition

```
P0 (hotfix · independent commit, ~1h)
  └─ wireBookHandlers + smoke test
        ↓ unblocks BookPickerModal/Wizard for real use
P2 · Real chat slice (~12-15 tasks, est. 1-2 weeks)
  ├─ Session storage model + IPC
  ├─ Composer routes to active provider
  ├─ Thread reads session.messages
  ├─ Tab ↔ session binding + persistence
  ├─ TranscriptDivision reads real event stream
  └─ SessionHistoryDivision reads session.messages
        ↓ unblocks tab/session reuse from sidebar
P3 · Book navigation slice (~10-12 tasks, est. 1 week)
  ├─ Sidebar workspaces ← BookStore.listRecent()
  ├─ Session list per workspace ← SessionStore (by bookId)
  ├─ "新建书籍" / "新建会话" buttons wired
  ├─ FilesDivision real: chokidar + tree + onClick
  ├─ EditorDivision real: read active chapter file
  ├─ LogsDivision drop mock init
  └─ 系统/工具 nav items get onClick (settings / "Coming soon" badges)
        ↓ unblocks per-message routing for popovers
P4 · Necessary popovers (~6-8 tasks, est. 3-5 days)
  ├─ Model selector popover
  ├─ Reasoning popover (thinking level)
  ├─ Slash menu: /clear /retry /rewind real; rest "Coming soon"
  ├─ AddToDialoguePopup real inject
  └─ GlobalSearchModal real search
```

### Why this order

- **P2 before P3:** the highest-frequency user need is conversational LLM work against the book — that's the core Cursor parity. Navigation niceness comes after the chat works.
- **P3 depends on P2:** sidebar session list, click-to-open-session, "+ 新建会话" all consume the SessionStore that P2 builds. Doing P3 first would require building a placeholder SessionStore twice.
- **P4 depends on P2 + P3:** Model / Reasoning popovers attach per-message routing metadata → require chat (P2). Slash `/retry` `/rewind` operate on the session → require session storage (P2). Search across sessions needs sessions to exist (P2) and books-as-search-scope (P3).

### Phase-internal sub-projects

Each phase will get its own spec + plan when it starts. Likely shape:

- **P2** → P2-1 session storage (no UI) · P2-2 composer real LLM · P2-3 tab↔session binding · P2-4 right-sidebar Transcript/SessionHistory wiring
- **P3** → P3-1 sidebar workspace data wiring · P3-2 sidebar session list + click · P3-3 FilesDivision real + clickable · P3-4 EditorDivision real · P3-5 nav-item onClick polish
- **P4** → P4-1 Model popover · P4-2 Reasoning popover · P4-3 Slash core 3 · P4-4 AddToDialoguePopup real · P4-5 GlobalSearchModal real

---

## Key cross-phase decisions (decide in P2 spec, locks later phases)

### 1. Session storage location

**Recommendation: per-book under `<bookRoot>/.swarm/sessions/`.**

Rationale:
- Sessions are book-contextual conversations; the binding is semantic.
- Cross-machine sync of a book carries its sessions along.
- Deleting a book cleans up its sessions naturally.

**Open question — no-book scratch chats:** what happens if a user opens Parnassus without a book and wants to chat? Two options:

- **(a) Allow scratch sessions** stored at `~/.parnassus/scratch-sessions/`, with an "adopt to book" action.
- **(b) Disable chat without a book** — composer is replaced by a hint "open a book to start chatting."

Pick in P2 spec. Lean toward (b) for the v1 implementation (simpler, defers the adopt-to-book UX); revisit when usage shows pain.

### 2. Session file format

**Recommendation: one JSON file per session at `<bookRoot>/.swarm/sessions/<sessionId>.json`.**

Rationale: matches the existing `<bookRoot>/.swarm/chapters/NNNN/text.md` style — human-readable, easy to diff, simple to back up. Performance acceptable up to ~10k messages per session, well above any realistic chat length. Append-only JSONL or SQLite would be over-engineering for the use case.

### 3. Tab persistence

**Recommendation: `<bookRoot>/.swarm/ui-state.json`.**

Stores `{ openSessionIds: string[], activeSessionId: string | null }` per book. Restored on book open. Cleared on book close.

### 4. Composer SubagentClient choice in P2

**Recommendation: start with `StandaloneSubagentClient(OpenAILikeClient(activeProvider))` (same client Pipeline uses) for symmetry.** Pi-ai integration is a P2-internal nice-to-have (gives streaming + multi-provider + OAuth) and goes in P2-2 if scope allows; otherwise it's a follow-up after P4.

---

## Cross-phase risks

- **P3 sidebar tightly coupled to P2 session storage shape.** Do not start P3 work until P2-1 (session storage IPC) is locked. If P2 storage shape changes mid-flight, P3 sidebar implementation has to refactor.
- **P4 Model / Reasoning popovers depend on P2 chat protocol supporting per-message routing override.** P2 must reserve a `metadata` field on the message shape (e.g., `{ modelOverride?, reasoningLevel? }`) even if not consumed in P2.
- **`useTabs` non-trivial rewrite.** Currently pure `useState`-based; P2 turns it into `useTabs(bookId)` that loads/saves from disk and associates tabs with session IDs (not `t${Date.now()}` synthetic IDs). All consumers of `useTabs` need to be updated in one pass.
- **No-book chat decision (key decision #1 above).** If option (a) is picked, P2 scope grows by ~3 tasks (scratch storage + adopt UI). Pick before P2 starts.

---

## P5+ deferred (recorded, not in current roadmap)

- 题材 / 模型配置-extended / 市场雷达 / 环境诊断 / 文风 / 导入 — user has reference designs from elsewhere; will revisit when those reference designs are ready to merge.
- 右侧栏 Muses / 文风审校 sub-tabs — Inkos migration UI surface, paired with the 市场雷达 batch above.
- DiffDivision real — requires git-style diff engine and Editor write-mode; separate effort.
- Multi-book parallel open — current BookManager singleton; would need re-architecting.
- Approval-gate UIs (plan / book-bible / chapter-proposal) — original P3 from the P1 spec's deferred list.
- Auditor report viewer (7th right-sidebar division).
- Recursive revise loop.
- Permissions / MCP / Skills popover behavior wiring.
- `MusesPipelinePopover` real data — optional in P4 if scope allows.

---

## Out-of-scope clarifier

This is a **roadmap**. It does not specify P2/P3/P4 architecture, data shapes, file paths, IPC channel names, or component-level edits. Each phase gets its own brainstorming session + design spec + implementation plan when work starts. This document's job is to fix the **sequence**, the **scope boundary** (Cursor-replacement bar; P5+ explicitly out), and the **cross-phase decisions** (session storage shape, no-book chat policy, tab persistence) that would cause rework if discovered mid-phase.

The next action after this spec is approved: write P0 hotfix as a tiny implementation plan and ship it. Then brainstorm P2 in its own session, using this roadmap's key-decisions section as input.
