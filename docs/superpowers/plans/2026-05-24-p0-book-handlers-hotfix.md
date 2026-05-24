# P0 Hotfix · wireBookHandlers Wiring — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** [docs/superpowers/specs/2026-05-24-gui-wireup-roadmap.md](docs/superpowers/specs/2026-05-24-gui-wireup-roadmap.md) (section "P0 Hotfix")

**Goal:** Wire the existing-but-never-invoked `wireBookHandlers()` into Electron main-process startup so all `book:*` IPC channels (list-recent, open, create, get-current, close) actually have handlers. Add a regression test that fails when this wiring is missing.

**Architecture:** [packages/desktop/main/ipc/book-handlers.ts](packages/desktop/main/ipc/book-handlers.ts) already exports `wireBookHandlers()` (registers 5 IPC handlers via `ipcMain.handle`). [packages/desktop/main/index.ts](packages/desktop/main/index.ts) imports and calls 8 sibling `wire*Handlers()` functions inside `app.whenReady()` — but never calls `wireBookHandlers`. Effect: every `book:*` channel returns "No handler registered" silently to the renderer, breaking BookPickerModal, NewBookWizard, and `useBook` initialization. Fix is a single import + single call. Regression test is a static source-check on `index.ts` (cheapest test that would catch this exact bug class).

**Tech Stack:** TypeScript 5.6 · Electron 33 · vitest 2 (already configured in `packages/desktop`).

---

## Context

Reading the existing wiring confirms the bug:

- [packages/desktop/main/ipc/book-handlers.ts:9](packages/desktop/main/ipc/book-handlers.ts) exports `wireBookHandlers(): void`.
- [packages/desktop/main/index.ts:1-12](packages/desktop/main/index.ts) imports `wireEventBridge`, `wireChatHandlers`, `wirePipelineHandlers`, `wireSettingsHandlers`, `wireFsHandlers`, `wireProviderHandlers`, `wireDialogHandlers`, `stopLogsTail`, `wireLogsTail` — **no `wireBookHandlers` import**.
- [packages/desktop/main/index.ts:76-86](packages/desktop/main/index.ts) `app.whenReady()` calls each of: `wireWindowControls`, `wireEventBridge`, `wireChatHandlers`, `wirePipelineHandlers`, `wireSettingsHandlers`, `wireFsHandlers`, `wireProviderHandlers`, `wireDialogHandlers`, `wireLogsTail` — **no `wireBookHandlers()` call**.

`packages/desktop/main/book/book-manager.ts` and `book-store.ts` are also wired into `book-handlers.ts` but unreachable through IPC due to the missing entrypoint call.

The chosen regression-test design is a static source check (read `index.ts` as text, assert it imports + calls `wireBookHandlers`). Rationale:

- The bug class is "main/index.ts forgets to call a wire function." A unit test on `wireBookHandlers` itself (mocking `ipcMain.handle`) would not catch this — the bug is in the caller, not the callee.
- Integration-testing `app.whenReady()` end-to-end requires booting Electron, which is impractical inside vitest.
- A 4-line regex check on `index.ts` source is bulletproof for this exact bug and costs nothing.

This same pattern (one test file per wired handler module that asserts the import + call exist in `index.ts`) is what the rest of P2/P3/P4 can use cheaply — and adding the first instance here establishes the pattern.

---

## File structure

```
packages/desktop/main/
  index.ts                     AMEND — add wireBookHandlers import + call
  index.wiring.test.ts         NEW — static source-check regression test
```

Two files touched. One commit.

---

## Tasks

### Task 1: Add the failing regression test

**Files:**
- Create: `packages/desktop/main/index.wiring.test.ts`

- [ ] **Step 1: Create the test file**

```ts
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const indexSource = readFileSync(join(here, 'index.ts'), 'utf8')

describe('main/index.ts handler wiring', () => {
  it('imports wireBookHandlers from ./ipc/book-handlers', () => {
    expect(indexSource).toMatch(
      /import\s*\{\s*wireBookHandlers\s*\}\s*from\s*['"]\.\/ipc\/book-handlers['"]/,
    )
  })

  it('calls wireBookHandlers() inside the whenReady block', () => {
    expect(indexSource).toMatch(/wireBookHandlers\(\s*\)/)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run from repo root:

```bash
corepack pnpm -r --filter @muses/desktop test index.wiring
```

Expected: both `it` blocks FAIL — the import regex and the call regex have nothing to match because `index.ts` doesn't reference `wireBookHandlers` yet.

If either test PASSES at this point, stop — the bug has already been fixed by another change and this hotfix may not be needed. Read `packages/desktop/main/index.ts` to confirm before proceeding.

### Task 2: Add the missing import + call in main/index.ts

**Files:**
- Modify: `packages/desktop/main/index.ts`

- [ ] **Step 1: Add the import line**

Find the existing imports block at the top of `packages/desktop/main/index.ts` (lines 4-11 — the eight `wire*` and `stopLogsTail` imports). Add a new line in alphabetical-by-source-path order between `wireChatHandlers` and `wireDialogHandlers` (which puts `book-handlers` first since `book/` sorts before `chat/`... actually since chat-handlers is at `./ipc/chat-handlers` and book-handlers is at `./ipc/book-handlers`, alphabetical-by-import-path order puts `book-handlers` first). Insert this line **above** the `wireChatHandlers` import:

```ts
import { wireBookHandlers } from './ipc/book-handlers'
```

The imports section should now read (in order):

```ts
import { wireEventBridge } from './ipc/event-bridge'
import { wireBookHandlers } from './ipc/book-handlers'
import { wireChatHandlers } from './ipc/chat-handlers'
import { wirePipelineHandlers } from './ipc/pipeline-handlers'
import { wireSettingsHandlers } from './ipc/settings-handlers'
import { wireFsHandlers } from './ipc/fs-handlers'
import { wireProviderHandlers } from './ipc/provider-handlers'
import { wireDialogHandlers } from './ipc/dialog-handlers'
import { stopLogsTail, wireLogsTail } from './ipc/logs-tail'
```

(The existing imports do not strictly follow alphabetical order — `wireEventBridge` is first by design. Place `wireBookHandlers` right after `wireEventBridge` to keep the block coherent.)

- [ ] **Step 2: Add the call inside `app.whenReady()`**

Find the `app.whenReady().then(() => { ... })` block (around line 76-92). Insert `wireBookHandlers()` immediately after `wireDialogHandlers()` and before `wireLogsTail()`. The block should read:

```ts
void app.whenReady().then(() => {
  wireWindowControls()
  wireEventBridge()
  wireChatHandlers()
  wirePipelineHandlers()
  wireSettingsHandlers()
  wireFsHandlers()
  wireProviderHandlers()
  wireDialogHandlers()
  wireBookHandlers()
  wireLogsTail()

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
```

Note ordering: `wireBookHandlers` is placed **after `wireDialogHandlers`** because BookManager's `book:open` / `book:create` semantically rely on the dialog handler being available (a future renderer hook may chain dialog → book IPCs in the same tick). Functionally the order does not matter — IPC handlers are independent — but this grouping reads better.

- [ ] **Step 3: Run the regression test to verify it now passes**

Run from repo root:

```bash
corepack pnpm -r --filter @muses/desktop test index.wiring
```

Expected: both `it` blocks PASS.

- [ ] **Step 4: Run typecheck**

Run from repo root:

```bash
corepack pnpm -r --filter @muses/desktop typecheck
```

Expected: clean exit, no errors. (Sanity-check that the new import resolves and doesn't trip TypeScript's `verbatimModuleSyntax` or similar.)

- [ ] **Step 5: Run the full desktop test suite**

Run from repo root:

```bash
corepack pnpm -r --filter @muses/desktop test
```

Expected: all tests pass (existing `pipeline-host.*.test.ts` + the new `index.wiring.test.ts`). The new test should appear in the output with 2 passing `it` blocks under `describe('main/index.ts handler wiring')`.

### Task 3: Commit

**Files:**
- Stage: `packages/desktop/main/index.ts`
- Stage: `packages/desktop/main/index.wiring.test.ts`

- [ ] **Step 1: Stage exactly these two files**

```bash
git add packages/desktop/main/index.ts packages/desktop/main/index.wiring.test.ts
```

Do NOT use `git add .` or `git add -A` — there is a large amount of untracked work in this repo from prior subprojects (`.parnassus-*` dirs, untracked spec/plan files in `docs/superpowers/`, etc.) that should not be swept into this commit.

- [ ] **Step 2: Verify only two files are staged**

```bash
git status -s
```

Expected: the staged section shows exactly `M packages/desktop/main/index.ts` and `A packages/desktop/main/index.wiring.test.ts`. Anything else staged means Step 1 was wrong; un-stage with `git restore --staged <path>` and re-stage just those two.

- [ ] **Step 3: Commit**

```bash
git commit -m "$(cat <<'EOF'
fix(desktop): wire wireBookHandlers() in main app.whenReady

book-handlers.ts has been exporting wireBookHandlers() since the P1
landing but main/index.ts never imported or called it, so every book:*
IPC channel (list-recent, open, create, get-current, close) returned
"No handler registered" silently. Effect: BookPickerModal's recent list
stayed empty, "打开其他文件夹..." appeared broken after dialog returned
a path, and NewBookWizard could not actually create a book.

Add the import + call. Add a static regression test that reads index.ts
source and asserts both the import and the call exist — catches this
exact bug class for any future wire*Handlers omission.
EOF
)"
```

- [ ] **Step 4: Verify the commit landed**

```bash
git log --oneline -1
```

Expected: top line is the new fix commit. `git status -s` no longer lists either of the two files in the worked tree.

---

## Verification

End-to-end:

1. Static regression test passes (`pnpm test index.wiring` in `packages/desktop`).
2. Full desktop test suite passes (`pnpm test` in `packages/desktop`).
3. Typecheck clean (`pnpm typecheck` in `packages/desktop`).
4. **Manual smoke (deferred to user, not gated on by this plan):** with the dev server running (`cd packages/desktop && pnpm dev`), click the Provider badge to ensure SettingsModal still works (sanity), then ⌘O to open BookPickerModal → click "打开其他文件夹..." → pick a folder containing a `.swarm/` dir → confirm the book opens (canvas leaves `NoBookEmptyState`, sidebar workspaces list refreshes via `book:list-recent`).

If a `.swarm/`-containing folder is not handy: NewBookWizard tab → fill in title/genre/etc + pick an empty folder → click 创建 → confirm the wizard closes cleanly (not stuck) and the canvas shows the new book. The Pipeline run path was already verified working in P1, so a full begin-chapter test is not required by this hotfix.

---

## Out of scope

- Adding parallel regression tests for the other 7 wired handlers (`wireEventBridge`, `wireChatHandlers`, etc.). The pattern established here is reusable but rolling it out is a polish pass, not a hotfix.
- Refactoring `main/index.ts` to extract `wireAllHandlers()` for easier testing. Would simplify future regression tests but is structural change beyond the hotfix scope.
- Any UI changes to BookPickerModal / NewBookWizard / sidebar — those become functional automatically once the IPC handlers are wired.
- P2 work (composer real LLM, session storage, tab/session binding) — separate spec/plan cycle.
