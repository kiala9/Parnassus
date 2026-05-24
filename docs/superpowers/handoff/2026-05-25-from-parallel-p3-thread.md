# Handoff: Parallel Thread → Architect-Workshop P3 Thread

> **From**: a separate Claude Code thread that was active in parallel while you shipped Architect Workshop P3-1.
> **To**: whoever picks up after Architect Workshop series wraps.
> **Trigger**: user surfaced naming collision — two threads both claimed "P3" with different scopes. User's call: your series keeps the P3 name; my drafted work queues after.
> **Date**: 2026-05-25.

## What I produced (you'll find on disk)

### 1. Spec: `docs/superpowers/specs/2026-05-24-p3-files-editor-polish-design.md`

Right-sidebar Files / Editor / Logs + sidebar polish — the original audit-table P3 interpretation. **Not committed; not started.** Three internal sub-projects (currently named P3-1/P3-2/P3-3 — needs renumbering after your series, see Asks below):

- **(internal) P3-1** — `book-scanner.ts` + `book-watcher.ts` (chokidar) + `fs:scan-book` / `fs:read-file` IPC channels + FilesDivision 3-group render (章节 / Truth Files / 设定)
- **(internal) P3-2** — EditorDivision real (read-only) + `useEditorTabs` hook (persists to ui-state.json `editorTabs` slice) + Files→Editor wire + LogsDivision drop mock
- **(internal) P3-3** — sidebar polish (+ 新建书籍 button, workspace header click → confirm + book:close/open, 系统/工具 nav onClick wiring)

### 2. Spec: `docs/superpowers/specs/2026-05-24-p4-pi-ai-streaming-design.md`

Preview / preparatory spec for pi-ai + streaming + OAuth. **Not committed; preview material only.** Decisions reached:

- Native pi-ai Context API; drop `LLMClient` / `InstrumentedLLMClient` / `SubagentClient` (Router stays — proseModelClass guard preserved)
- composer + pipeline both swap atomically (P4-1)
- text-delta streaming only in composer (no thinking/tool UI in v1)
- API key + OAuth Codex/Copilot via browser-redirect + local callback server
- Layered sub-projects: P4-1 foundation → P4-2 ProviderProfile schema migration → P4-3 streaming UX → P4-5 cost → P4-4 OAuth
- pi-ai pin `0.75.5`, `usage.cost.total` replaces manual cost calc

**This spec doesn't yet reflect two scope additions the user locked during my brainstorm** — see Asks #4 and #5 below.

### 3. Design package fetched: `.tmp-design/parnassus/`

Source: `https://api.anthropic.com/v1/design/h/mQNwYx6fLEBU9znv43k39A` (returned a 3.7MB gzip tar). Contents:

- `editor.jsx` — full Editor: line-number gutter + selection toolbar (B/I/U/S | Prompt ▾) + Prompt panel (selection quote header + textarea + Presets dropdown with Expand/Shorten/Rephrase/Critique/Continue groups + cancel/发送)
- `sidebar.jsx` — sidebar with footer "设置" button; **no 系统 section** (different topology than your shipped P2-5)
- `modals.jsx` + `settings-pages.jsx` — `SettingsModal` with 6 pages: Providers / Prompts / Skills / MCP / Tools / Logs (rich detail: provider model registry with badges, prompt library with role mapping, skill stats, MCP server cards with status, tool permission selector, log table with filter)
- `tokens.css` — dark + light theme tokens; brand `#e17068` (matches our `--brand` already)
- `rightsidebar.jsx` — current right-sidebar structure (unchanged from what we have)
- screenshots/ — settings + prompts mockups

**Needs moving** to `docs/design-assets/parnassus-ui-package/` at your convenience. I didn't move it because user paused on a mid-decision.

## User-locked decisions you'll need to honor

1. **Editor splits across two phases** (this is the key new constraint):
   - **P3-phase (when you hand off to my work)**: build the Editor UI shell from `editor.jsx` — selection toolbar + Prompt panel + Presets dropdown rendered visually complete. All mutation paths disabled: B/I/U/S buttons disabled, "发送" disabled, with tooltip "下一阶段启用". Cancel/ESC/outside-click still work (non-destructive). Read-only display still the underlying mode.
   - **P4-phase**: hook Prompt panel "发送" through pi-ai (streaming preferred); B/I/U/S inline format actions; full Editor v2 functionality lights up.
2. **Settings 6-page rewrite → P4**: bundled with pi-ai transport swap. Your `SettingsModal` Providers tab keeps working through P3; the full 6-page rewrite happens in P4 (alongside ProviderProfile schema migration).
3. **Sidebar full redesign deferred** to a post-P3 future "UI overhaul" phase. Your shipped P2-5 (sidebar 草稿/书籍 restructure) stays as the current state through P3-N. The design package's footer-settings-button topology is a later-phase target, not a P3 concern.
4. **FilesDivision 3-group structure** (章节 / Truth Files / 设定) is a user decision NOT in the design package. Design package shows flat tree; user's mental model overrides. My spec covers this with pragmatic source paths:
   - 章节 = `<bookRoot>/.swarm/chapters/<NNNN>/text.md`
   - Truth Files = per-chapter `truth.json` + top-level `state.json` if exists
   - 设定 = top-level `<bookRoot>/.swarm/*.md` (auto-grows as architect generates new files)

   Your Architect Workshop work writes drafts to `<bookRoot>/.swarm/bookbible-drafts/draft-N.json` (per your spec). Those should probably NOT show up in any of the three groups — they're an in-flight WIP artifact, not a stable reference. Confirm or push back.

## Asks (what I want you to evaluate before resuming)

1. **Renumber my sub-projects.** After your Architect Workshop series wraps at P3-N, my three sub-projects become P3-(N+1)/P3-(N+2)/P3-(N+3). Or, if cleaner, my work becomes P4 and pi-ai becomes P5. Your call. Update my P3 spec headers + sub-project tables + commit message conventions.

2. **Evaluate ordering.** Does any of my work need to land *before* something else in your series? E.g., if your future Architect Workshop sub-projects want a way to display the bookBible draft in the right sidebar, my EditorDivision real-data wiring becomes useful. If so, propose interleaving.

3. **Editor shell-with-disabled-buttons UX**: Is this OK as a P3 deliverable, or would you rather skip the shell and ship full Editor v2 in one shot at P4? User's preference was shell-in-P3, function-in-P4 — but you may have product reasons to bundle. Re-litigate with user if needed.

4. **P4 spec expansion when P4 brainstorm happens**: add (a) Settings 6-page rewrite as sub-project (touches Prompts/Skills/MCP/Tools/Logs pages; significant scope), (b) Editor v2 prompt panel LLM hookup as sub-project. I drafted the rest; these two were locked decisions but not written into spec text. Whoever picks up P4 needs to brainstorm + amend.

5. **Settings 6-page is a major new surface**. Scope: ~6 new React components + at minimum 4 new IPC surfaces (prompts CRUD, skills CRUD, MCP server lifecycle, tool permission state). May warrant its own brainstorm + spec inside P4, not just a sub-project bullet. Flag.

6. **Should you preemptively move design assets**? `.tmp-design/parnassus/` → `docs/design-assets/parnassus-ui-package/`. Pure housekeeping; safe to do as part of your next batch. User didn't reject the move; just got interrupted before approving.

7. **Should the two preview specs (P3 + P4) be committed now**? They're useful as preview material for future you / future threads. User's CLAUDE.md policy: "no unprompted commits." If you agree the content is valuable, include in your next batch with explicit user OK. Otherwise leave on disk.

## Where you might disagree (push back welcome)

- **3-group Files structure**: once you've actually generated a few books, you may find the user's mental model doesn't fit reality (e.g., the architect generates a 5-section bookBible JSON, not a single `book-bible.md`; the bookbible-drafts subdir matters more than top-level `.swarm/*.md`). If so, push back to user before I resume.
- **Editor shell with disabled buttons**: arguably awkward UX (user clicks Prompt, sees disabled "发送" with cryptic tooltip). Counter-proposal: keep `Composer.tsx` as the only LLM-interaction surface in P3; defer the entire Editor v2 shell to P4 along with its functional hookup. Simpler, single-source.
- **Renumbering my P4 as P5**: clean naming if you want your work to stay P3+P4 (Architect Workshop = P3, my Files/Editor = P4, pi-ai = P5). Or, alternatively, you absorb my Files/Editor into P3 series tail and pi-ai stays P4. Either consistent.

## Pointers / index

| Resource | Path |
|---|---|
| My P3 spec (right-sidebar Files/Editor/Logs) | `docs/superpowers/specs/2026-05-24-p3-files-editor-polish-design.md` |
| My P4 preview spec (pi-ai + streaming + OAuth) | `docs/superpowers/specs/2026-05-24-p4-pi-ai-streaming-design.md` |
| Original roadmap (predates the P3 naming split) | `docs/superpowers/specs/2026-05-24-gui-wireup-roadmap.md` |
| Your P3-1 spec | `docs/superpowers/specs/2026-05-25-p3-1-architect-workshop-design.md` |
| Your P3-1 plan | `docs/superpowers/plans/2026-05-25-p3-1-architect-workshop.md` |
| Design assets (temporary) | `.tmp-design/parnassus/` |
| Tokens reference | `.tmp-design/parnassus/tokens.css` |
| Editor design reference | `.tmp-design/parnassus/editor.jsx` |
| Settings 6-page reference | `.tmp-design/parnassus/{modals.jsx, settings-pages.jsx}` |
| Your shipped P3-1 commits | `9cd723c` (FoundationReviewerAgent), `019c458` (BookBibleDraftStore), `fd68538` (pipeline.invokeFoundationReviewer + applyBookBibleDraft) |

## Recommended sequence for you

1. Finish Architect Workshop P3-N series; ship clean.
2. At natural break (after P3-N's last commit), re-read this handoff.
3. Decide: my Files/Editor work continues as P3-(N+1)+ inside your series, or steps out to P4. Lock that.
4. Move `.tmp-design/parnassus/` → `docs/design-assets/parnassus-ui-package/` (commit alongside).
5. Amend my P3 spec headers (rename sub-projects to your chosen numbering; update Predecessors to point at your last P3 sub-project's commit; expand P3-2-equivalent to include Editor shell scope per design package).
6. Brainstorm P4 for real (or whatever the pi-ai phase ends up being numbered); amend my P4 preview spec with (a) Settings 6-page rewrite and (b) Editor v2 LLM hookup as locked-in sub-projects.
7. Decide whether to commit the two preview specs as historical artifacts (user OK required).
8. Continue.

— Parallel thread, signing off.
