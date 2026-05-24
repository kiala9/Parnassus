# P3 · Right-Sidebar Files / Editor / Logs + Sidebar Polish — Design Spec

> **Status**: brainstormed 2026-05-24; amended 2026-05-25 post-P2-7 (Architect Workshop) ship — 设定 group source rewritten to read from `bookbible-drafts/` instead of top-level `*.md`.
> **Branch target**: `feat/gui-rewrite` (continues post `35ac271`; P2-7 ArchitectWorkshop + P2-8 reaudit-harness already shipped).
> **Hard dependency**: P2-7 (`bookbible-drafts/draft-N.json` + `index.json` schema) — 设定 group resolves bookBible via `index.json.finalIndex`. Without P2-7, that group is empty.
> **Parent roadmap**: [docs/superpowers/specs/2026-05-24-gui-wireup-roadmap.md](2026-05-24-gui-wireup-roadmap.md)
> **Successor (preview-only, not the next phase to ship)**: [P4 pi-ai + streaming + OAuth spec](2026-05-24-p4-pi-ai-streaming-design.md) — drafted ahead but waits for P3 to land first.
> **P5+ explicitly out** (kept off this spec): editable Editor (write mode + autosave UX), DiffDivision real, Approval-gate UIs (plan / book-bible / chapter-proposal), Auditor report viewer (7th right-sidebar division), Custom prompts settings page, 题材 / 市场雷达 / 环境诊断 / 文风 / 导入 real behavior.

## Context

After P2 ships, Parnassus chat works end-to-end (real provider, persistent sessions, scope-aware tab strip, scratch ↔ book adopt). The sidebar lists real books and sessions. But the **right sidebar** still reads mock data in 3 of its 6 divisions, and several sidebar nav items are dead. Pipeline can write a chapter to disk, but the user can't browse those files in the GUI; they have to switch to Cursor / Explorer.

P3 closes that gap. FilesDivision becomes the three-group document index (chapters / truth files / settings) of the current book. EditorDivision shows whichever file the user clicks, read-only. LogsDivision drops its `LOG_LINES` mock seed and renders only real `event:log` lines. The sidebar's `+ 新建书籍` button, workspace-header click-to-switch, and 系统/工具 nav onClicks all get wired (or marked "Coming soon" with a badge for items still slated for later phases).

The cost-benefit case for grouping this slice as one phase: the work is small (8-12 tasks across 3 sub-projects), shares a common scope ("right-sidebar + sidebar polish") that's easy to test together, and it unblocks the user from needing to leave Parnassus to inspect what the pipeline wrote. P4 (pi-ai transport swap) is a much larger phase queued behind P3 — keeping them in separate brainstorm/spec/plan cycles avoids interleaving risk.

---

## Goals & non-goals

**Goals**

1. **FilesDivision** displays the current book's three logical document groups in a single scroll panel:
   - **章节** — one row per chapter dir under `<bookRoot>/.swarm/chapters/<NNNN>/`, surfacing the canonical `text.md`.
   - **Truth Files** — per-chapter `truth.json` snapshots (one row per chapter).
   - **设定** — virtualized from the final `bookbible-drafts/draft-N.json` (resolved via `bookbible-drafts/index.json.finalIndex`). The draft's five string fields (`storyFrame` / `volumeMap` / `roles` / `bookRules` / `pendingHooks`) appear as five virtual rows. Clicking any row opens that field's markdown content in Editor. **Plus** any top-level `<bookRoot>/.swarm/*.md` files (none today post-P2-7 AW, but the group auto-grows if future agents write reference docs there).
2. **EditorDivision** is fully wired:
   - Tabs persist across app restart (per-book, stored in the existing `<bookRoot>/.swarm/ui-state.json` alongside chat tabs).
   - Click on a FilesDivision row opens that file in a new (or reused) Editor tab AND auto-switches the right-sidebar division to Editor.
   - Read-only body. `.md` rendered with per-line `<MdLine>` gutter (line numbers) + design's tokenizer (h1/h2/quote/p/blank + bold/italic inline); `.json` rendered via light syntax-highlighting; `.jsonl` per-line JSON syntax (first 1000 lines).
   - Files >2MB show a head-of-file with a "truncated" banner.
   - **Selection UI shell** ported verbatim from `docs/design-assets/parnassus-ui-package/jsx/editor.jsx`: when text is selected in the body, a floating toolbar appears (`B / I / U / S | Prompt ▾`); clicking Prompt opens an inline panel with the selection quoted, a free-form textarea, a Presets dropdown (改长改短 / 改写 / 自定义), and cancel/send buttons. **All mutation/LLM paths are disabled in P3** — format buttons + send button render disabled with tooltip "P4 启用". Cancel / ESC / outside-click close the panel. P4 flips the disabled flags + wires send through pi-ai.
3. **LogsDivision** drops the `LOG_LINES` mock seed. Initial state empty; populates from `event:log` only.
4. **File watcher (chokidar)** listens to `<bookRoot>/.swarm/**` while a book is open. Changes (debounced 250ms) emit `event:book-files-changed`; renderer rescans via `fs:scan-book`. Pipeline-written new chapters or truth files appear in FilesDivision without user action. **Ignored paths**: `bookbible-drafts/` (AW owns its own browsing UI), `.tmp` files (atomic-write artifacts), `*.bak`.
5. **Sidebar polish**:
   - "+ 新建书籍" button at the 书籍 section header opens `BookPickerModal` (existing).
   - Clicking a non-active workspace header triggers a confirm dialog ("切换到 X — 当前 Editor / 标签状态会暂存。继续？"), then `book:close()` + `book:open(<path>)`.
   - 系统/模型配置 → opens `SettingsModal` (existing, default tab).
   - 系统/日志 → toggles right-sidebar active division to Logs.
   - 系统/题材 + all 工具 entries → "Coming soon" badge + disabled state.
6. **fs IPC contract** rewritten to be book-aware and group-aware. `fs:list-files` (uses `process.cwd()`, broken) and `fs:read-chapter` (over-narrow — chapter-num + canonical filename only) deleted after migration. Replaced with `fs:scan-book` + `fs:read-file` (path scoped to current book root).

**Non-goals (deferred)**

- **Editor write mode / inline format actions.** Body stays read-only; B/I/U/S buttons stay disabled in P3. Editing + autosave + conflict-with-pipeline + Ctrl-S + markdown source-vs-rendered are a separate spec.
- **Prompt panel functional path (LLM send).** UI shell visible in P3 but disabled; functional send wiring lands in P4 alongside pi-ai transport.
- **DiffDivision real data.** Stays mock; needs a git-style diff engine + Editor write mode coupling. Out.
- **FilesDivision multi-select, batch operations, drag-reorder.** Out.
- **In-Editor inline search / find-replace.** Out (Cmd-F passes through to Chromium default).
- **Approval-gate UIs** (plan / book-bible / chapter-proposal review surfaces). Out.
- **Auditor report viewer (7th right-sidebar division).** Out.
- **Recursive revise UI.** Out.
- **`MusesPipelinePopover` real data.** Stays mock. Optional P4 extension if scope allows there.
- **GlobalSearchModal real backend.** Stays mock. Slated for P4.
- **AddToDialoguePopup real inject.** Stays partial. P4 territory.
- **题材 / 文风 / 市场雷达 / 环境诊断 / 导入 real behavior.** "Coming soon" badges only.
- **Permissions / MCP / Skills popovers behavior.** Display-only, unchanged.

---

## Architecture

### Layered overview

```
packages/desktop/
  main/
    book/
      book-scanner.ts                — NEW: scanBook(rootDir) → BookFileSnapshot
                                        (reads chapters dir + resolves final bookBible
                                         draft via bookbible-drafts/index.json + scans
                                         top-level .swarm/*.md as legacy fallback;
                                         pure I/O, no caching)
      book-watcher.ts                — NEW: ChokidarWatcher per active book.
                                        On change: debounce 250ms → emit
                                        webContents.send('event:book-files-changed',{bookId,paths})
                                        Lifecycle hooked to book:open / book:close.
    ipc/
      fs-handlers.ts                 — REWRITE:
                                        - delete fs:list-files (broken, no callers post P3-1)
                                        - keep fs:read-chapter through P3-1; delete in P3-2
                                          after EditorDivision moves off it
                                        - add fs:scan-book → BookFileSnapshot
                                        - add fs:read-file{bookId, relPath} → {content, truncated}
                                        - uses bookManager.getCurrent().summary.path (not cwd)
                                        - safePath validation in fs:read-file (no symlink escape)
      book-handlers.ts               — AMEND: book:open registers watcher;
                                        book:close releases it (synchronously, in handler)
    index.ts                         — AMEND: same wireFsHandlers; bookWatcher lifecycle
                                        hooked to PipelineHost.bookOpened/bookClosed events
  preload/
    index.ts                         — AMEND:
                                        - add fs.scanBook(bookId)
                                        - add fs.readFile(bookId, relPath)
                                        - add events.onBookFilesChanged(cb)
                                        - remove fs.listFiles after P3-1 propagation
                                        - remove fs.readChapter after P3-2 propagation
  shared/
    ipc-contract.ts                  — AMEND: new types + channels (see Data model section)
  renderer/
    hooks/
      use-files.ts                   — REWRITE:
                                        - delete useChapterFiles (replaced)
                                        - delete useChapterText (replaced by useFileContent)
                                        - add useBookFiles(): {snapshot, refresh, loading}
                                        - add useFileContent(bookId, relPath): {content, loading,
                                            truncated, error}
                                        - both subscribe to event:book-files-changed
      use-editor-tabs.ts             — NEW: useEditorTabs(bookId): {tabs, activeTabId,
                                        openFile(entry), closeTab(id), setActive(id)}
                                        Reads/writes editorTabs slice of ui-state.json (debounced 200ms)
      use-logs.ts                    — AMEND: drop LOG_LINES import + initial seed; start empty
      use-right-sidebar.ts           — AMEND (or extend if exists): setActiveDivision(name) exposed
                                        for cross-component triggers (FilesDivision → Editor switch,
                                        SystemNavItem 日志 → Logs)
    components/
      right-sidebar/
        FilesDivision.tsx            — REWRITE: 3 group headers + grouped rows + onSelectFile
        EditorDivision.tsx           — REWRITE: tabs from useEditorTabs; useFileContent for body;
                                        react-markdown + json highlight
        LogsDivision.tsx             — AMEND: drop mock fallback row; clean empty-state copy
        RightSidebar.tsx             — AMEND: thread setActiveDivision through provider/context;
                                        FilesDivision row click triggers Editor switch
      sidebar/
        WorkspacesSection.tsx        — AMEND: header '+ 新建书籍' button → BookPickerModal;
                                        workspace header click → confirm dialog → book:close
                                        + book:open
        SystemNavItem.tsx            — AMEND: 模型配置/日志 wired; 题材 'Coming soon'
        ToolsNavItem.tsx             — AMEND: all items 'Coming soon' badge
      empty-state/
        NoFileSelectedState.tsx      — NEW: EditorDivision empty state when no active tab
      common/
        ComingSoonBadge.tsx          — NEW: small grey badge component (reused by System/Tools)
```

### Data flow — open a chapter from FilesDivision

```
[user clicks 'first chapter row' in FilesDivision]
  │
  ▼ onSelectFile({ kind:'chapter', chapter:1, relPath:'.swarm/chapters/0001/text.md' })
  │
useEditorTabs.openFile(entry)
  ├─ if (tab with relPath exists) → setActiveTabId(it.id)
  ├─ else → push new tab { id: genId('tab'), relPath, title: '第 0001 章 · text.md' }
  │         setActiveTabId(newTab.id)
  ├─ persist via debounced ui-state:write
  │
  ▼
useRightSidebar.setActiveDivision('editor')
  │
  ▼ render: EditorDivision rerenders with new activeTabId
  │
useFileContent(bookId, relPath)
  ├─ ipc.invoke('fs:read-file', { bookId, relPath }) → { content, truncated }
  ├─ subscribe event:book-files-changed; if changed paths include this relPath → refetch
  │
  ▼
EditorDivision renders content via:
  - .md  → <ReactMarkdown remarkPlugins={[remarkGfm]}>
  - .json → <SyntaxHighlighter language='json'> with prism light theme
  - other → <pre> raw
  ├─ if truncated → top banner '文件超过 2MB，显示前 2MB'
```

### File watcher lifecycle

```
book:open(path) handler
  ├─ existing: bookManager.open(path) → BookSummary
  ├─ NEW: bookWatcher.attach(summary.path) ← creates Chokidar watcher on .swarm/**
  │   options: { ignoreInitial:true,
  │              awaitWriteFinish:{stabilityThreshold:100, pollInterval:50},
  │              depth: 4 }
  │   on add/change/unlink: bufferedPaths.push(relPath); scheduleEmit()
  │   scheduleEmit (debounced 250ms):
  │      webContents.send('event:book-files-changed', { bookId, paths: bufferedPaths })
  │      bufferedPaths = []
  └─ return summary

book:close() handler
  ├─ NEW: await bookWatcher.detach()  ← synchronous close before returning
  └─ existing cleanup
```

`bookWatcher` is a singleton on PipelineHost (matches the singleton BookManager). Only one watcher active at a time. `attach()` calls `detach()` first if a previous one exists (defensive race-handling).

---

## Data model & IPC contract

```ts
// shared/ipc-contract.ts — ADDITIONS

export interface BookFileSnapshot {
  bookId: string
  chapters: ChapterFileEntry[]                // sorted by chapter ascending
  truthFiles: TruthFileEntry[]                // per-chapter then book-level
  settings: SettingFileEntry[]                // sorted by filename
  scannedAt: string                            // ISO timestamp
}

export interface ChapterFileEntry {
  chapter: number                              // 1..N (rendered as 0001 in UI via padStart)
  textPath: string                             // '.swarm/chapters/0001/text.md'
  hasText: boolean
  byteCount: number                            // 0 if !hasText
}

export interface TruthFileEntry {
  chapter: number                              // 1..N
  filePath: string                             // 'chapters/0001/truth.json'
  byteCount: number
}

export type SettingFileEntry =
  | {                                          // virtual bookBible section
      kind: 'bookbible-section'
      section: 'storyFrame' | 'volumeMap' | 'roles' | 'bookRules' | 'pendingHooks'
      draftIndex: number                       // resolved from bookbible-drafts/index.json.finalIndex
      sourcePath: string                       // '.swarm/bookbible-drafts/draft-N.json'
      byteCount: number                        // length of the section string
    }
  | {                                          // legacy / future top-level .md
      kind: 'top-md'
      filename: string                         // e.g. 'reference.md'
      filePath: string                         // '.swarm/<filename>'
      byteCount: number
    }

interface IpcRequest {
  // existing P1/P2 channels unchanged ...

  // === NEW in P3-1 — book-aware file IO ===
  'fs:scan-book':       { bookId: string }
  'fs:read-file':       {
    bookId: string
    relPath: string                                // project-relative inside book root.
                                                   // Validation: resolved abs path MUST stay inside
                                                   // bookRoot; otherwise throws 'PathEscape'.
    extract?: {                                    // OPTIONAL: when set, file is JSON-parsed and
      kind: 'bookbible-section'                    //   the named field is returned as the markdown
      section:                                     //   string. Used by FilesDivision's 设定 group
        | 'storyFrame' | 'volumeMap'                //   virtual rows to read individual bookBible
        | 'roles' | 'bookRules' | 'pendingHooks'    //   sections from draft-N.json.
    }
  }

  // === DELETIONS scheduled across P3-1 / P3-2 ===
  // P3-1 deletes: 'fs:list-files'
  // P3-2 deletes: 'fs:read-chapter'
}

interface IpcResponse {
  'fs:scan-book':       BookFileSnapshot
  'fs:read-file':       {
    relPath: string
    content: string                              // UTF-8; head of file if truncated
    truncated: boolean                           // true if file > 2MB
  }
}

interface RendererEvents {
  // existing P1/P2 events unchanged ...

  // === NEW in P3-1 ===
  'event:book-files-changed': {
    bookId: string
    paths: string[]                              // changed paths (relative to bookRoot)
                                                  // empty array → caller should full rescan
  }
}
```

### `UiState` schema extension (P3-2)

```ts
// shared/session.ts — AMEND existing UiState

export interface UiState {
  openTabs: string[]                              // existing: chat session ids
  activeTabId: string | null                      // existing
  editorTabs?: {                                  // NEW (optional for backward-compat)
    openFiles: Array<{ id: string; relPath: string }>
    activeFileId: string | null
  }
}
```

Legacy ui-state.json files without `editorTabs` load as `{ editorTabs: undefined }`; the hook treats that as `{ openFiles: [], activeFileId: null }`. No migration write — only when the user opens a file does the new field get persisted.

### IPC invariants

- `fs:scan-book` rejects sync when `bookId` is not the currently-open book (BookManager singleton). No cross-book scanning.
- `fs:read-file` enforces `path.resolve(bookRoot, relPath).startsWith(bookRoot)`. Symlinks are dereferenced before the check.
- `fs:read-file` reads at most 2MB into `content`; remainder discarded with `truncated: true`. 2MB threshold is constant; no override.
- `event:book-files-changed` is fire-and-forget. Renderer subscribers handle their own debouncing if needed (hook-level useBookFiles already does 0ms — it refetches per event; chokidar already debounced 250ms upstream).
- On `book:close`, watcher releases synchronously *before* the handler returns, so a subsequent `book:open` always gets a clean slate.

---

## Component behavior detail

### FilesDivision (P3-1)

```
<FilesDivision>
  <Group header='章节' count={chapters.length}>
    {chapters.map(c => (
      <Row onClick={() => onSelectFile({kind:'chapter', ...c})}>
        '第 {pad4(c.chapter)} 章 · text.md'  +  '({approxWordCount} 字)'   ← byteCount/3 rounded
      </Row>
    ))}
  </Group>
  <Group header='Truth Files' count={truthFiles.length}>
    {truthFiles.map(t => (
      <Row onClick={() => onSelectFile({kind:'truth', ...t})}>
        {t.kind === 'chapter-truth' ? `truth.json · ${pad4(t.chapter)}` : t.filePath}
      </Row>
    ))}
  </Group>
  <Group header='设定' count={settings.length}>
    {settings.map(s => (
      <Row onClick={() => onSelectFile({kind:'setting', ...s})}>
        {s.filename}
      </Row>
    ))}
  </Group>
  <RefreshButton onClick={refresh} />                    ← also auto-refreshes on event
</FilesDivision>
```

**Empty states**:
- No book opened → "请先打开书籍" + button → `BookPickerModal`.
- Book opened but all 3 groups empty → "尚未生成章节，运行 begin-chapter 开始" (chapter group hint only).
- Book opened but a single group empty → that group header still shows with `count=0` and no rows under it (consistent visual).

### EditorDivision (P3-2)

```
<EditorDivision>
  <RsTabs
    tabs={tabs.map(t => ({id: t.id, title: shortTitle(t.relPath)}))}
    activeId={activeTabId}
    onSelect={setActive}
    onClose={closeTab}
    onAdd={undefined}                                       ← '+' button hidden in P3-2
                                                              (no "blank tab" concept; tabs always
                                                              tied to a real file)
  />
  <div className="rs-editor-meta">
    <span>{shortTitle(activeTab.relPath)}</span>
    <span className="dot">·</span>
    <span>{approxWordCount} 字</span>
  </div>
  {activeTabId === null
    ? <NoFileSelectedState />
    : <MarkdownBody relPath={activeTab.relPath} bookId={bookId} />}
  <EditorSelectionOverlay />                                 ← portal: toolbar + Prompt panel
</EditorDivision>
```

#### Body rendering (`MarkdownBody`)

- Uses the **line-by-line tokenizer** pattern from `docs/design-assets/parnassus-ui-package/jsx/editor.jsx` (`parseMd`):
  per visible block emits an `<MdLine num kind>` with a left-side line-number gutter and the rendered content. Tokens: `h1`, `h2`, `quote`, `p`, `blank`.
  `renderInline` handles `**bold**` and `*italic*` inside paragraphs.
- For `.json` body: skip the markdown parser; render via `react-syntax-highlighter` (prism JSON light theme) inside a single `<MdLine kind="raw">` so the gutter is still consistent.
- `.jsonl`: split by `\n`; show first 1000 lines, each with JSON syntax + own line number.
- For unknown extension: raw `<pre>` (no gutter).
- Loading / error / truncated banners stay as previously specified.

`prettyJson(content)`: tries `JSON.parse` + `JSON.stringify(_, null, 2)`; on parse fail returns raw content.

#### Selection UI shell (P3-2 — disabled functionality, P4 enables)

The Editor renders the **full selection-interaction surface** from the design package (`editor.jsx`), but every mutation / LLM path is **inert in P3**. Goal: visually complete; click-through to "P4 启用" tooltips. When P4 lights up the pi-ai transport + Editor v2 wiring, the same UI starts working without a re-design.

`<EditorSelectionOverlay />` renders into `document.body` via portal. It listens for selection inside the active `MarkdownBody`, tracks `selRect` + `selText` + persistent client-rects (since the native browser selection gets lost when the textarea takes focus).

```
SELECTION DETECTED in MarkdownBody
  │
  ▼ overlay paints persistent highlight rects (mirroring native selection)
  │
  ▼ floating toolbar appears above selRect:
      [ B ] [ I ] [ U ] [ S ]  |  [ ✨ Prompt ▾ ]
      └─── all 4 format buttons disabled (cursor: not-allowed)
          tooltip: '行内编辑将在 P4 启用'
      └─── Prompt button enabled — clicking toggles the Prompt panel
  │
USER CLICKS Prompt
  │
  ▼ <EditorPromptPanel /> opens, positioned below the selection
      panel content:
        ┌─────────────────────────────────────────────┐
        │ <quote icon> selectedText (truncated 200ch) │
        ├─────────────────────────────────────────────┤
        │ <textarea placeholder='描述你想做什么…'>     │
        │  (autoFocus, fully functional locally —     │
        │   user can type; state is discarded on      │
        │   close, no persistence in P3)              │
        ├─────────────────────────────────────────────┤
        │ [✨ Presets ▾]          [取消] [↑ 发送]    │
        │   └ dropdown opens; rows ARE clickable     │
        │      (pure visual selection state)         │
        │   └ 取消 closes panel                       │
        │   └ 发送 disabled, tooltip '将在 P4 启用'  │
        └─────────────────────────────────────────────┘
  │
ESC / outside-click / 取消 → panel closes; selection cleared.
```

Presets dropdown content matches design's `PROMPT_PRESETS` exactly (3 groups: 改长改短 · 改写 · 自定义). Clicking a preset row sets `activePreset` state but does nothing else; the chosen label appears on the Presets trigger button visually.

**Disabled-state messaging**: each disabled control's tooltip says `行内编辑将在 P4 启用` (format buttons) / `Prompt 发送将在 P4 启用 · 当前仅 UI 预览` (send). The "为什么这是 disabled" answer lives in the tooltip — no separate help text in the UI.

**No LLM IPC calls** from this overlay. No event wiring. P4 will add a `pipeline:editor-prompt` (or similar) IPC channel and hook the send button to it; that decision lands in P4.

References: `docs/design-assets/parnassus-ui-package/jsx/editor.jsx` (full reference implementation including all selection tracking, portal rendering, persistent highlight, ESC/outside-click teardown). Port it verbatim into renderer; gate functional bits per above.

### LogsDivision (P3-2 — small)

```
<LogsDivision>
  {lines.length === 0
    ? <EmptyHint>'log lines will appear here once activity starts'</EmptyHint>
    : <Lines lines={lines}>...}
</LogsDivision>
```

Remove the existing mock-data fallback row entirely. `useLogs()` starts with `lines: []` and only grows via `event:log`.

### WorkspacesSection (P3-3)

```
<SectionHeader>
  '书籍'
  <IconButton onClick={openBookPickerModal} aria-label='新建书籍'>+</IconButton>
</SectionHeader>
{recentBooks.map(book => (
  <WorkspaceFolder
    bookId={book.bookId}
    onHeaderClick={async () => {
      if (book.bookId === current?.bookId) return    // already active
      const ok = await confirm('切换到 "' + book.bookTitle + '" — 当前 Editor / 标签状态会暂存。继续？')
      if (!ok) return
      await ipc.invoke('book:close')                  // session/ui-state already auto-persisted
      await ipc.invoke('book:open', { path: book.path })
    }}
  />
))}
```

The "暂存" wording is accurate: chat session tabs + editor tabs both persist to per-book `ui-state.json`, so re-opening the original book restores them.

### SystemNavItem + ToolsNavItem (P3-3)

```
const SYSTEM_ITEMS = [
  { label: '模型配置', icon: ..., onClick: () => openSettingsModal({tab: 'providers'}) },
  { label: '日志',     icon: ..., onClick: () => setRightSidebarActive('logs') },
  { label: '题材',     icon: ..., comingSoon: true },
]
const TOOLS_ITEMS = [
  { label: '文风',     icon: ..., comingSoon: true },
  { label: '导入',     icon: ..., comingSoon: true },
  { label: '市场雷达', icon: ..., comingSoon: true },
  { label: '环境诊断', icon: ..., comingSoon: true },
]
```

Each row with `comingSoon: true` renders `<ComingSoonBadge />` and ignores clicks (visual disabled state + cursor:not-allowed).

---

## Sub-project decomposition

Each sub-project gets its own brainstorm-light + spec-light + plan + ship cycle when started.

| Sub | Title | Scope | UI Δ | IPC Δ |
|---|---|---|---|---|
| **P3-1** | fs IPC reshape + FilesDivision real | book-scanner.ts + book-watcher.ts. fs-handlers rewrite (cwd → bookManager.getCurrent().path; delete fs:list-files; add fs:scan-book + fs:read-file). preload + ipc-contract extensions. useBookFiles hook rewrite. FilesDivision 3-group render. **No Editor / no onClick yet** — clicking a row is a no-op until P3-2. | FilesDivision only | +fs:scan-book, +fs:read-file, +event:book-files-changed, −fs:list-files |
| **P3-2** | EditorDivision real + selection-UI shell + Files→Editor wire + Logs de-mock | useEditorTabs hook. ui-state.json schema extends with editorTabs (lazy-write). EditorDivision rewrite: per-line `<MdLine>` body via design's tokenizer; selection toolbar (B/I/U/S + Prompt) + Prompt panel (selection quote + textarea + Presets dropdown + cancel/send) ported verbatim from `docs/design-assets/parnassus-ui-package/jsx/editor.jsx`, **all mutation/LLM paths disabled** with "P4 启用" tooltips. RightSidebar wiring so FilesDivision row click triggers division switch. LogsDivision drop mock seed. NoFileSelectedState. Delete fs:read-chapter (move EditorDivision off it first). | EditorDivision / RightSidebar / LogsDivision / FilesDivision interaction / NoFileSelectedState + EditorSelectionOverlay portal | −fs:read-chapter; UiState payload grows |
| **P3-3** | Sidebar polish | '+ 新建书籍' header button → BookPickerModal. Workspace header click → confirm + book:close + book:open. SystemNavItem (模型配置 → SettingsModal; 日志 → setRightSidebarActive; 题材 → ComingSoon). ToolsNavItem all ComingSoon. New ComingSoonBadge component. | Sidebar full | none |

### Dependency graph

```
P3-1 (foundation: fs + watcher + Files render)
  ├──→ P3-2 (Editor needs fs:read-file; cross-div wire needs scan data)
  └──→ P3-3 (sidebar polish — independent, but post-P2 sidebar restructure must already exist)
```

P3-3 has no hard dependency on P3-1 or P3-2; it touches only sidebar files. Ship after P3-1/P3-2 anyway for cleaner sub-project boundaries.

### Recommended ship order

`P3-1 → P3-2 → P3-3`. Each ships independently; users see incremental wins (Files visible → Editor usable → sidebar polished).

---

## Locked decisions

| Decision | Locked | Why |
|---|---|---|
| FilesDivision grouping | 3 groups: 章节 / Truth Files / 设定 | User explicit |
| 章节 source | `<bookRoot>/.swarm/chapters/<NNNN>/text.md` | Canonical chapter file |
| Truth Files source | per-chapter `chapters/<NNNN>/truth.json` only | Lean v1; if future writes add book-level state files, extend then. No `state.json` is written today. |
| 设定 source (primary) | virtualized rows from `bookbible-drafts/draft-N.json` (N = `index.json.finalIndex`); 5 sections: storyFrame / volumeMap / roles / bookRules / pendingHooks | P2-7 (Architect Workshop) is the source of truth for bookBible. Group is empty until user finalizes a draft. |
| 设定 source (legacy / future) | additionally lists any top-level `<bookRoot>/.swarm/*.md` files | None today; placeholder for future reference docs |
| Ignored paths (FilesDivision + watcher) | `bookbible-drafts/`, `*.tmp`, `*.bak`, dot-files | bookbible-drafts is AW's territory; tmp/bak are atomic-write artifacts |
| File watcher | chokidar (new dep) | Cross-platform stability over fs.watch quirks |
| Watcher scope | `<bookRoot>/.swarm/**` only, depth 4 | Avoid scanning entire book directory; user-authored files outside `.swarm/` not in scope |
| Watcher debounce | 250ms; `awaitWriteFinish: {stabilityThreshold: 100, pollInterval: 50}` | Pipeline writes burst; coalesce |
| Editor body mode | Read-only v1 | Editable mode (inline format, AI rewrite) shifts to P4 as Editor v2 sub-project. P3 ports body rendering only. |
| Editor selection UI shell | Selection toolbar (B/I/U/S + Prompt) + Prompt panel (selectedText quote + textarea + Presets dropdown + cancel/send) rendered visually complete from design package; format buttons + send button disabled with "P4 启用" tooltips; cancel/ESC/outside-click work | Visual completeness now means P4 only needs to flip the disabled-flag + add the IPC send wire; no re-design later. UX downside (disabled buttons feel awkward) is accepted as price of single-design-pass. |
| Editor body line-numbers | Per-line `<MdLine>` with gutter; matches design's tokenizer | Visual consistency with design package; sub-50 LOC parser |
| Editor design reference | `docs/design-assets/parnassus-ui-package/jsx/editor.jsx` | Port verbatim; gate functional paths |
| Markdown renderer | `react-markdown` + `remark-gfm` | Safe (no innerHTML), light, sufficient |
| JSON renderer | `react-syntax-highlighter/dist/esm/light` with `prism` JSON only | <50KB gzipped; sufficient for read-only |
| JSONL renderer | Split by newline; show first 1000 lines with per-line JSON syntax | Pragmatic; large traces won't blow up renderer |
| File size limit | 2MB head; truncated banner shown | Prevent loading multi-MB JSONL into memory |
| File → Editor binding | Click in FilesDivision → useEditorTabs.openFile + setRightSidebarActive('editor') | Recommended UX; one source of truth (useEditorTabs) |
| Editor tab persistence | Stored as `editorTabs` slice of per-book `ui-state.json` | Single store, debounced 200ms write |
| '+ 新建书籍' behavior | Opens existing `BookPickerModal` (recent + "new" path) | Reuses existing component |
| Workspace switch | confirm dialog → `book:close` + `book:open` (chat + editor tabs auto-persisted by P2's ui-state) | Singleton BookManager constraint; explicit user confirmation |
| 系统/模型配置 | Opens `SettingsModal` at default tab | Existing modal |
| 系统/日志 | Toggles right-sidebar active division to Logs | New cross-component glue (useRightSidebar.setActiveDivision) |
| 系统/题材 + 工具 all | ComingSoon badge + disabled | Roadmap deferral |
| `fs:list-files` deletion | In P3-1 | No callers post P3-1 rewrite |
| `fs:read-chapter` deletion | In P3-2 (NOT P3-1) | EditorDivision still references it through P3-1's lifecycle |
| `fs:read-file` size policy | Hard 2MB head; no per-request override | Constant simplicity |
| Empty-state copy | Chinese, terse; specific to scenario | UX consistency with existing canvas empty states |
| ComingSoonBadge styling | Small grey badge with "即将上线" text; disabled cursor | Visual consistency |

---

## Error handling

| Scenario | UX | State |
|---|---|---|
| No active book + user navigates to Files/Editor/Logs division | Each division shows "请先打开书籍" hint + BookPickerModal entry; no IPC call | Idle |
| `fs:scan-book` race: book closed mid-call | Main returns empty `BookFileSnapshot`; renderer renders the empty-book hint | No throw, no toast |
| `fs:read-file` path escape attempt (symlink, ..) | Main throws `PathEscape`; renderer catches → toast "该文件不可访问"; closes the offending tab | Tab closed |
| `fs:read-file` file deleted between scan and read | Main returns `{content:'', truncated:false}` with empty content; renderer renders "(文件已删除)" + greys the tab | Tab preserved (user can close) |
| `fs:read-file` file too large (>2MB) | Returns head 2MB + `truncated:true`; Editor shows banner; rest of file accessible via OS filesystem | Tab preserved |
| Chokidar setup fails (permissions / EMFILE) | Watcher remains detached; renderer relies on manual refresh; console.warn message | No watcher; user can still click Refresh |
| Watcher burst (pipeline writes 10 files in 100ms) | Debounce 250ms coalesces into one `event:book-files-changed`; renderer rescans once | Eventual consistency |
| Workspace switch confirm dialog cancelled | Current book + tabs unchanged; no IPC calls fired | No-op |
| Watcher detach fails on book:close (rare) | console.warn; force-detach on next book:open via attach()'s defensive cleanup | Self-healing |
| editorTabs persistence write fails | console.warn; in-session tabs still work; on restart loses tab state for that book | Eventual consistency acceptable |
| react-markdown parse error (malicious / broken .md) | ErrorBoundary catches; renders "failed to render markdown:" + raw content in `<pre>` | Tab preserved |
| Editor tab restored points to missing file | useFileContent returns error state; Editor shows "(file missing)" + greys tab | Tab preserved until user closes |
| User clicks workspace header WHILE pipeline is running on current book | Confirm dialog still appears; if confirmed, `book:close` is called which may abort the in-flight run (existing P1/P2 behavior); P3 does not add new protection here | Same as today's book:close |

---

## Testing strategy

### Unit (vitest in `packages/desktop/main/`)

```
# P3-1
main/book/book-scanner.test.ts                  NEW
  - empty book root → snapshot { chapters:[], truthFiles:[], settings:[] }
  - book root with chapters/0001/{text.md, truth.json} → chapter entry + truth entry
  - multiple chapters → ascending order
  - bookbible-drafts/index.json with finalIndex=2 + draft-2.json present → settings entries
    for all 5 sections, sourcePath = '.swarm/bookbible-drafts/draft-2.json', draftIndex=2
  - bookbible-drafts/index.json with finalIndex=null → settings group empty for bookbible
    (but legacy top-md .md files still listed)
  - top-level legacy `.md` files (e.g. user-created reference.md) → settings 'top-md' entries
  - ignored: dot-files, bookbible-drafts/ subdir (when iterating top-level scan), *.tmp / *.bak,
    non-{md,json,jsonl} noise, files in unexpected subdirs
  - byteCount matches fs.stat().size
main/book/book-watcher.test.ts                  NEW
  - chokidar fires add/change/unlink → 250ms debounce → single emit
  - rapid bursts coalesce
  - second attach() detaches first
  - detach awaits chokidar close (synchronous semantics from caller POV)
main/ipc/fs-handlers.test.ts                    REWRITE
  - fs:scan-book happy path (returns book-scanner output)
  - fs:scan-book without active book → empty snapshot
  - fs:read-file happy path
  - fs:read-file path escape via .. → throws PathEscape
  - fs:read-file path escape via symlink resolved → throws PathEscape
  - fs:read-file >2MB → truncated head + truncated:true
  - fs:read-file file missing → returns {content:'', truncated:false}
  - fs:list-files channel not registered (introspection)
main/index.wiring.test.ts                       EXTEND
  - wireBookHandlers still called (existing)
  - wireFsHandlers still called

# P3-2
main/sessions/ui-state-store.test.ts            EXTEND
  - editorTabs slice round-trip
  - legacy ui-state.json without editorTabs loads as undefined
  - editorTabs schema: {openFiles: [{id, relPath}], activeFileId}
  - migration is implicit (lazy) — no rewrite on read

# P3-3 — main has no scope; all renderer-side
```

### Renderer unit (vitest + @testing-library/react)

```
# P3-1
renderer/src/hooks/use-files.test.tsx           NEW
  - useBookFiles initial load via fs:scan-book
  - event:book-files-changed triggers refetch
  - bookId change cancels prior + restarts
renderer/src/components/right-sidebar/
  FilesDivision.test.tsx                        NEW
  - renders 3 group headers + group counts + entries
  - empty book → empty hint with BookPickerModal trigger
  - empty group within opened book → header present, count=0, no rows
  - row click → onSelectFile prop called with entry

# P3-2
renderer/src/hooks/use-editor-tabs.test.tsx     NEW
  - openFile adds tab + sets active
  - openFile on existing relPath reuses tab (no dup)
  - closeTab removes; if was active, fallback to rightmost remaining
  - persistence debounced 200ms
  - bookId change reloads from new ui-state
renderer/src/components/right-sidebar/
  EditorDivision.test.tsx                       NEW
  - .md content renders headings + paragraphs (smoke)
  - .json content renders JSON syntax with prettify
  - truncated banner shown when truncated:true
  - no tabs → NoFileSelectedState
  - file missing error → tab greyed + message
  RightSidebar.test.tsx                         AMEND
  - FilesDivision row click switches active division to 'editor'
  - useRightSidebar.setActiveDivision plumbed correctly
  LogsDivision.test.tsx                         NEW
  - initial empty state (no mock seed)
  - event:log adds line; renders with level + time
  - >MAX_LINES → ring buffer drops oldest

# P3-3
renderer/src/components/sidebar/
  WorkspacesSection.test.tsx                    NEW
  - '+ 新建书籍' click opens BookPickerModal
  - workspace header click on current book → no-op
  - workspace header click on different book → confirm shown
  - confirm yes → book:close + book:open invoked in order
  - confirm no → no IPC
  SystemNavItem.test.tsx                        NEW
  - 模型配置 click → openSettingsModal called
  - 日志 click → setRightSidebarActive('logs') called
  - 题材 click → no action (ComingSoon)
  ToolsNavItem.test.tsx                         NEW
  - all items render ComingSoon badge + ignore clicks
renderer/src/components/common/
  ComingSoonBadge.test.tsx                      NEW
  - renders text + disabled styling
```

### Manual smoke (`pnpm dev`, after each sub ships)

**After P3-1**:
1. Launch with a test fixture book that has `.swarm/chapters/0001/{text.md, truth.json}` and a finalized bookBible (`bookbible-drafts/index.json` with `finalIndex` set + matching `draft-N.json`) → FilesDivision shows 章节 row (chapter 0001), Truth Files row (truth.json · 0001), and 5 设定 rows (storyFrame/volumeMap/roles/bookRules/pendingHooks).
2. Run `pipeline:begin-chapter-full-run` for chapter 2 → FilesDivision auto-updates (章节 row 2 appears, Truth Files row 2 appears) without manual refresh — within 1-2s.
3. Open a second book → FilesDivision swaps to new book's content.

**After P3-2**:
4. Click "第 0001 章 · text.md" → right sidebar switches to Editor; tab opens with markdown rendered.
5. Click "truth.json · 0001" → new tab appears; JSON syntax highlight visible.
6. Click any 设定 row (e.g. "roles") → new tab opens; Editor shows the roles markdown section extracted from draft-N.json.
7. Close a tab; open another; close all → NoFileSelectedState shown.
8. Quit + relaunch → previously open editor tabs restored (per book).
9. Switch books → editor tabs swap to new book's persisted tabs.
10. LogsDivision starts empty; trigger a pipeline run → log lines appear from `event:log` only.

**After P3-3**:
11. Click "+ 新建书籍" in sidebar → BookPickerModal opens.
12. Click another workspace header → confirm dialog → "继续" → book swaps; chat tabs + editor tabs follow.
13. Click 系统/模型配置 → SettingsModal opens at Providers tab.
14. Click 系统/日志 → right sidebar switches to LogsDivision.
15. Click 系统/题材 or any 工具 item → tooltip / badge "Coming soon"; no action.

### Static regression

- `main/index.wiring.test.ts` extended with `it` blocks for any new wire functions (none expected in P3 — wireFsHandlers / wireBookHandlers already wired in P0/P1).

---

## Migration risks

1. **`fs:read-chapter` deletion timing.** EditorDivision uses it through P3-1's lifecycle (P3-1 doesn't touch EditorDivision). P3-2 must finish migrating Editor to `fs:read-file` *before* deleting `fs:read-chapter`. Both happen in P3-2's commit. Out-of-order risk: don't delete `fs:read-chapter` until EditorDivision is on `useFileContent`.

2. **chokidar Windows performance on large books.** Books with >500 chapters could see watcher cold-start lag (1-2s on Windows for ~500 sub-dirs). Acceptable for v1; if it becomes painful, switch to `polling: true` with longer interval. Document the threshold in the plan.

3. **bookManager.getCurrent() race during book close.** `fs:scan-book` and `fs:read-file` both call `getCurrent()`. If a `book:close` is mid-flight, getCurrent() may return null between handlers. Both handlers return an empty snapshot / empty content rather than throwing — safe degradation.

4. **chokidar `awaitWriteFinish` interaction with snapshot-store atomic-write pattern.** snapshot-store uses `mkdir + writeFile` (not atomic rename). chokidar's `awaitWriteFinish:{stabilityThreshold:100}` should be enough; if it misses an event because file finished writing before stability check, debounce + manual refresh button fills the gap.

5. **react-markdown bundle size.** `react-markdown` + `remark-gfm` adds ~80KB gzipped. Acceptable for a desktop app. If concerned, lazy-load EditorDivision's heavy renderers via `React.lazy` (defer to plan).

6. **ui-state.json schema additive but legacy-aware.** New `editorTabs` field is optional. Loading an old ui-state.json sees `editorTabs: undefined`, hook treats as empty. New writes include `editorTabs`. If user goes back to a pre-P3 build of Parnassus, the new field will be silently dropped on save (or kept, depending on validator strictness in P2). Validator should pass through unknown fields rather than strip — verify in P3-2 implementation.

7. **Workspace switch dialog wording accuracy.** "暂存" claim only holds if both chat + editor tabs are persisted to ui-state.json. P2 already does chat tabs; P3-2 adds editor tabs. P3-3's confirm dialog should ship *after* P3-2 to be honest. If P3-3 ships before P3-2 for some reason, soften wording or hold off.

8. **Cross-component division switch.** `useRightSidebar.setActiveDivision` must be a stable accessor (context-based or a global store) reachable from both FilesDivision and SystemNavItem. If RightSidebar currently holds the active-division state locally as `useState`, refactor to context in P3-2.

9. **Editor tab id collisions on rapid open.** `genId('tab')` uses `ts36-rand6` (project standard). Collision probability negligible. No special handling.

10. **Empty `truth.json` from old runs.** Older chapters may have empty or malformed truth.json. `useFileContent` reads raw; `prettyJson` parses with try-catch; renders raw on failure. No crash.

---

## Cross-phase considerations

- **P4 doesn't depend on P3.** P4's transport swap is renderer-orthogonal; right-sidebar Files/Editor/Logs work doesn't intersect.
- **P3 + P2 ui-state.json coexistence.** P2 ships `openTabs` + `activeTabId`. P3-2 adds `editorTabs` slice. Same file, additive write. Single-writer-per-book lock from P2 already serializes writes.
- **bookBible approval gate** = P2-7 ArchitectWorkshop, shipped. Plan / chapter-proposal approval gates remain P5+ (likely new right-sidebar divisions or modals). P3 doesn't add any new divisions; the 6-icon strip in RsIconStrip stays as-is.
- **Future Editor write mode.** Will need conflict-with-pipeline strategy: pipeline may write text.md while user has it open. P3 read-only side-steps this; write-mode spec will need debouncing, dirty-marker UX, and resolution policy.

---

## Out of scope (recorded for future)

- Editable Editor (write mode + autosave + dirty markers + conflict with pipeline)
- DiffDivision real
- Approval-gate UIs (plan / book-bible / chapter-proposal review surfaces)
- Auditor report viewer (7th right-sidebar division)
- Recursive revise loop UI
- Custom prompts settings page (P5+; reference: fanfande_studio)
- 题材 / 文风 / 市场雷达 / 环境诊断 / 导入 real behavior (sidebar 系统/工具 entries)
- 右侧栏 Muses / 文风审校 sub-tabs (Inkos migration UI)
- GlobalSearchModal real backend (P4)
- `MusesPipelinePopover` real data (P4 optional)
- AddToDialoguePopup real inject (P4)
- Inline find-in-file
- Multi-select file operations, batch open
- Editor tab drag-reorder
- File preview thumbnails
- Watch user-authored files outside `.swarm/`
- Permissions / MCP / Skills popovers behavior

---

## Known debt entering P3

- `mock-data/index.ts` exports `FILE_TREE`, `LOG_LINES` — P3-1 and P3-2 each drop their respective import. Other mock-data exports (PROGRESS_ITEMS, etc.) may still be consumed by surfaces not in P3 scope; do not chase deletions outside the P3 surface.
- The existing `RsTabs` component supports an `onAdd` prop (for the `+` button to add a new tab). P3-2's EditorDivision hides this by passing `undefined`. If future Editor adds blank-tab support, the affordance is already there.
- `FilesDivision`'s existing flat-list code is full delete; no salvageable behavior.
- `useChapterText` (current name) gets replaced by `useFileContent` with a different signature (`(bookId, relPath)` vs `(chapter)`). One caller (EditorDivision) — update it in P3-2.
