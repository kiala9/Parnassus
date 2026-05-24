# @muses/desktop — Parnassus

Parnassus is the desktop GUI for [Muses](../../README.md), built as an Electron + Vite + React + TypeScript app. The visual design is a 1:1 port of the Claude Design handoff bundle archived at `<repo-root>/.parnassus-design/`.

**P1 (Foundation + single-shot full pipeline) shipped 2026-05-24.** The app is now genuinely usable end-to-end: configure a provider, open/create a book, click "开始本章 N", watch the full Muses pipeline run, decide whether to revise once after audit, and have the finished chapter saved on disk.

## Quick start

```bash
# from repo root
corepack pnpm install
corepack pnpm build              # build writing-* packages first
cd packages/desktop
corepack pnpm dev                # launches the Electron window
```

First-launch flow:
1. Titlebar shows "⚠ 未配置 Provider" — click it → SettingsModal opens.
2. Add a provider profile (OpenAI-compatible: OpenAI / Anthropic-via-proxy / DeepSeek / OpenRouter / LiteLLM). API key is stored encrypted at rest via Electron `safeStorage`.
3. Test connection from the form; on green-tick, save and set active.
4. Canvas shows `<NoBookEmptyState />` — click 「新建书籍」 → wizard collects title / genre / platform / target chapters / chapter word count / brief.
5. Util-bar exposes a "开始本章 N" button — click it, the run drawer slides up and ticks through every phase live (phase / token counter / cost / log tail).
6. After `audit` lands, the drawer pauses with a revise-gate panel: per-module audit summary + top 5 issues + `[跳过] / [运行 Revise]` choice.
7. Skip → approve as-is. Run → one revise pass with `mode: 'instruct'` + default instruction, then re-extract / re-reconcile / re-audit / approve.
8. On completed, drawer auto-dismisses and the saved `<book>/.swarm/chapters/NNNN/text.md` is visible in Files / Editor divisions.

## Scripts

| Script           | Purpose                                                                |
|------------------|------------------------------------------------------------------------|
| `pnpm dev`       | Boot the Electron window with HMR (electron-vite).                     |
| `pnpm build`     | Bundle `main` + `preload` + `renderer` into `dist/`.                   |
| `pnpm typecheck` | `tsc --noEmit` across the whole package.                               |
| `pnpm test`      | Vitest — provider-store + book-manager + pipeline-host integration tests. |
| `pnpm package`   | Build + run `electron-builder` to produce installers.                  |

## Layout

```
packages/desktop/
├── electron.vite.config.ts        # multi-config (main / preload / renderer)
├── shared/ipc-contract.ts         # typed IPC channel shapes (request / response / events)
├── main/                          # Electron main process (Node)
│   ├── index.ts                   # app lifecycle + window + IPC wiring
│   ├── pipeline-host.ts           # SubagentClient + EventBus factory
│   ├── providers/                 # ProviderStore (electron-store + safeStorage) + OpenAI-like factory
│   ├── book/                      # BookStore (recent) + BookManager (per-book Pipeline lifecycle)
│   ├── stores/                    # electron-store wrappers (theme / window bounds)
│   └── ipc/                       # one file per channel group
│       ├── pipeline-handlers.ts   # full-run orchestrator + revise gate
│       ├── provider-handlers.ts   # CRUD + test connection
│       ├── book-handlers.ts       # open / create / close
│       ├── dialog-handlers.ts     # native folder picker
│       ├── chat-handlers.ts       # composer chat
│       ├── settings-handlers.ts   # theme persistence
│       ├── fs-handlers.ts         # chapter file reading
│       ├── event-bridge.ts        # EventBus → webContents.send
│       └── logs-tail.ts           # chokidar tail of decisions.jsonl
└── renderer/
    ├── index.html
    ├── public/                    # logos
    └── src/
        ├── App.tsx                # grid shell + popover orchestration
        ├── hooks/                 # use-theme · use-tabs · use-chat · use-pipeline-status · use-providers · use-book · use-begin-chapter · use-files · use-logs
        ├── styles/                # tokens.css + globals.css + p1-additions.css
        ├── components/
        │   ├── icons.tsx                  # 32 stroke-based icons
        │   ├── titlebar/                  # AppTitleBar · SessionTabStrip · ProviderBadge
        │   ├── sidebar/                   # SidebarContent · SidebarPeekPortal · ParnassusLogo
        │   ├── empty-state/               # NoBookEmptyState
        │   ├── settings/                  # SettingsModal · ProviderList · ProviderForm
        │   ├── book/                      # BookPickerModal · NewBookWizard
        │   ├── status/                    # PipelinePhaseChip
        │   ├── canvas/                    # CanvasView · UtilityBar · Thread · Message · Composer · BeginChapterButton · PipelineRunDrawer · InlineSideChat · QuoteAttach
        │   ├── composer-menus/            # SlashMenu · ChipMenu · Model · Reasoning · Permissions · MCP · Skills
        │   ├── right-sidebar/             # 6 divisions: Transcript · Files · Editor · Diff · SessionHistory · Logs
        │   └── overlays/                  # MusesPipelinePopover · GlobalSearchModal · AddToDialoguePopup
        └── mock-data/
```

## What's wired (P1)

| Surface                                                  | Status |
|----------------------------------------------------------|--------|
| Provider config (CRUD + test connection)                 | ✅ ProviderStore + SettingsModal; safeStorage encryption |
| Real LLM (OpenAI-compatible HTTP)                        | ✅ `OpenAILikeClient` in writing-core |
| Book lifecycle (open / create / close)                   | ✅ BookManager + BookStore (recent persistence) |
| New book wizard (Architect input fields)                 | ✅ `NewBookWizard.tsx` |
| Begin-chapter full-run orchestrator                      | ✅ `main/ipc/pipeline-handlers.ts` |
| Revise gate (interactive — skip / run)                   | ✅ `PipelineRunDrawer.tsx` revise panel |
| Consolidate-buffer-10 (sliding-window)                   | ✅ orchestrator post-completed |
| Auto-approve other gates (book-bible / plan / proposal)  | ✅ orchestrator events: `event:gate-auto-approved` |
| Pipeline status display                                  | ✅ `PipelinePhaseChip` live from `pipeline:status` + events |
| Files / Editor reflect chapter saved                     | ✅ `event:chapter-saved` triggers refresh |
| EventBus → renderer (`event:muses`, llm.call, etc.)      | ✅ `event-bridge.ts` |
| Composer chat (separate from full-run)                   | ✅ still via MockSubagentClient (real-LLM swap = P2) |
| Theme + window bounds + last-opened-book persistence     | ✅ electron-store |
| Native folder picker (NewBookWizard / open book)         | ✅ `dialog:pick-folder` IPC |
| Global keyboard shortcuts                                | ✅ ⌘B sidebar, ⌘K search, ⌘, settings, ⌘O book picker |
| Window controls (frame:false)                            | ✅ IPC for minimize / maximize / close |
| A11y polish — aria-labels on icon-only buttons           | ✅ Lighthouse a11y target ≥ 95 |

## Intentionally deferred (P2 / P3)

- **Composer chat → real LLM via active provider.** Currently chat still uses MockSubagentClient. Trivial swap planned for P2.
- **Chat history → planner context.** Brainstorm-then-commit flow (P2).
- **Approval-gate UI for plan / book-bible / chapter-proposal.** Currently auto-approved. P3 adds inline review panels.
- **Recursive revise.** Only one revise round per run today. P3 adds the "revise again?" loop.
- **Slash command execution.** Composer slash menu types into textarea but does not trigger Pipeline ops. P3 wires them.
- **Auditor report viewer.** Right-sidebar division for AuditReport visualization. P3.
- **Real diff division.** Currently mock. Real git-style diff requires editor work. P3.
- **Editor save / autosave.** Editor division is read-only display. P3.
- **Per-agent routing UI.** RouterConfig fully wired but only `defaultModel` exposed. P3.
- **Skills / MCP / Permissions menus.** Display-only. P3+.
- **Color-contrast token rework.** Some `text-3` / `text-4` muted text fails WCAG AA — design choice; separate effort.
- **Multi-book switching.** Tabs are local UI state; one book at a time in P1. P3.

## Design provenance

The UI was iterated 15+ rounds in claude.ai/design between 2026-05-23 and 2026-05-24. The handoff bundle (`.parnassus-design/`) contains:

- `chats/chat1.md`, `chats/chat2.md` — design conversation transcripts
- `project/parnassus/*.jsx` + `tokens.css` — source prototype components
- `project/parnassus/Parnassus UI Prototype.html` — runnable single-file prototype

P1 spec: [docs/superpowers/specs/2026-05-24-parnassus-p1-design.md](../../docs/superpowers/specs/2026-05-24-parnassus-p1-design.md)
P1 plan: [docs/superpowers/plans/2026-05-24-parnassus-p1-implementation.md](../../docs/superpowers/plans/2026-05-24-parnassus-p1-implementation.md)
