# P6-1 G v2 — UI Design Guide (for agy)

> **Purpose**: Hard guard-rail for UI workers (especially agy) implementing P6-1 G v2 frontend tasks (T5 SettingsRoutingPage / T6 ComposerRoutingChip / T7 LogsPage filter). Read this **before** writing any `.tsx` or `.css`. The main spec (`2026-05-28-p6-1-g-router-design.md`) describes WHAT to build; this file describes HOW it must look + behave to stay coherent with Parnassus.

> **Authority**: Anything contradicting this file in the main spec defers to this file for UI choices. For data / IPC / schema, defer back to the main spec.

---

## §1 Project context

Parnassus = Electron + Vite + React desktop GUI for the Muses Chinese web-fiction pipeline. UI is in `packages/desktop/renderer/src/`. Tokens are defined in `packages/desktop/renderer/src/styles/tokens.css` (dark / light variants); base layout / class library in `packages/desktop/renderer/src/styles/globals.css`.

The visual character is: dark-first (light-mode parity), **subtle / restrained**, monospace accents for technical data (model slugs, timestamps), Stone-palette warm-grays, single brand color `#e17068` reserved for emphasis, no gradients, no animation flourish, no emoji in UI copy (with one exception, see §6.2).

---

## §2 MUST USE — project CSS tokens

**Always** use these CSS variables — never inline color values, never invent new variables, never copy values from this file into the CSS body (use `var(--token-name)`).

| Purpose | Token |
|---|---|
| Primary text (titles, body) | `var(--text-1)` |
| Secondary text (labels, supporting copy) | `var(--text-2)` |
| Tertiary text (meta, model slugs, timestamps, byline) | `var(--text-3)` |
| Disabled / very low contrast | `var(--text-4)` |
| Brand color (active button, emphasis) | `var(--brand)` |
| Brand hover | `var(--brand-hover)` |
| Brand soft (subtle brand background) | `var(--brand-soft)` |
| Brand border | `var(--brand-border)` |
| Border subtle (low-emphasis divider) | `var(--border-subtle)` |
| Border default | `var(--border)` |
| Border strong (emphasized divider) | `var(--border-default)` |
| Surface hover subtle | `var(--surface-hover-subtle)` |
| Surface hover | `var(--surface-hover)` |
| Surface hover strong | `var(--surface-hover-strong)` |

**Forbidden tokens that DO NOT EXIST in this project** (do not write CSS variables with these names — they silently fail and the UI disappears):

- `--text-muted`, `--text-primary`, `--text-secondary`
- `--accent-blue`, `--accent-orange`, `--accent-red`, `--accent-green`
- `--border-color`, `--bg-color`, `--background`
- Any `--color-*` variable

Map any reference in an external spec / mockup to project tokens first:

| Generic name (from mockups) | Project token |
|---|---|
| text-muted | `--text-4` |
| text-primary | `--text-1` |
| text-secondary | `--text-3` |
| border-color | `--border` |
| accent-blue | `--brand` |
| accent-orange | `--brand-hover` |
| warning | `--brand` (Parnassus has no separate warning color) |

---

## §3 CSS class naming

Each component gets a short prefix; all class names are kebab-case (no BEM `__` `--`, no Tailwind, no inline `style={{}}` except for one-off transient flags).

| Component | Prefix |
|---|---|
| SettingsRoutingPage | `.srp-*` |
| ComposerRoutingChip | `.composer-routing` (container) + `.composer-routing-chip`, `.composer-routing-pop`, `.crp-*` (popover internals) |
| LogsPage new row | `.logs-row-router-decision` and reuse existing `.logs-*` row idiom |
| ToggleGroup (if introduced) | `.srp-toggle` (do **not** introduce a new shared toggle component) |

Class declarations live in `packages/desktop/renderer/src/styles/globals.css`, appended to the existing namespace blocks (search for `/* prov-page */` and `/* set-prompts-page */` for placement idiom).

---

## §4 MUST NOT do

1. **Do not** introduce a new CSS variable / token. If the look needs a new color, use the brand-soft / brand-border / surface-hover variants of existing tokens.
2. **Do not** add inline `style={{}}` for styling. Reserve inline style for runtime-derived values only (e.g., dynamic width %).
3. **Do not** add a third-party UI library (no Tailwind, no MUI, no shadcn, no framer-motion, no Radix). Pure CSS + React.
4. **Do not** add emoji to UI copy with one exception: the routing chip leading icon `🛣` (already specified in the main spec). All other copy is plain text.
5. **Do not** add UI-side language switching / i18n keys. Copy is Chinese (interface) + English (technical terms like provider slugs / agent names — keep them as-is, do **not** translate `writer`, `auditor`, etc.).
6. **Do not** restructure / refactor existing Settings pages beyond adding the new tab. The 5th tab is additive only.
7. **Do not** add `useEffect` for derived state (use `useMemo`).
8. **Do not** add `try / catch` swallowing errors from `window.muses.routing.set` — let them bubble; renderer error boundary handles them.

---

## §5 Look-and-feel reference (read these before coding)

| Aspect | Reference file |
|---|---|
| Settings page outer chrome (modal + sidebar + content) | `packages/desktop/renderer/src/components/settings/SettingsModal.tsx` |
| Settings sub-page body idiom (padding, headers) | `packages/desktop/renderer/src/components/settings/SettingsLogsPage.tsx` |
| Existing dropdown form rows + save button idiom | `packages/desktop/renderer/src/components/settings/ProviderForm.tsx` (inside `prov-page` block) |
| Right-sidebar chat byline (model slug 9.5px mono `--text-3`) | `packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx:34-37` + `.rs-chat-model` in globals.css |
| Tabs idiom (if needed inside the page) | `packages/desktop/renderer/src/components/right-sidebar/RsTabs.tsx` |
| Composer container (mount point for chip) | search `<Composer` in `packages/desktop/renderer/src/components/canvas/` |
| Tokens (read whole file once) | `packages/desktop/renderer/src/styles/tokens.css` |
| Globals (read `prov-page`, `set-prompts-page`, `rs-chat-*` blocks) | `packages/desktop/renderer/src/styles/globals.css` |

---

## §6 Component-specific visual spec

### §6.1 SettingsRoutingPage

**Outer:** copy the `prov-page` body chrome (padding, h2 / h3 typography, divider rules). Page header:

```tsx
<div className="srp-page">
  <h2 className="srp-title">Routing</h2>
  <p className="srp-subtitle">为每个 agent 指定模型；写作中可以在 Composer 顶部的 chip 看到当前生效路由。</p>
  ...
</div>
```

- `.srp-title` font-size, weight, color = identical to `.prov-page h2` (mirror in globals.css).
- Subtitle: `--text-3`, 12–13px.

**Simple / Advanced toggle (top of page, right-aligned):**

```tsx
<div className="srp-toggle">
  <button className={view==='simple' ? 'srp-toggle-active' : ''}>Simple</button>
  <button className={view==='advanced' ? 'srp-toggle-active' : ''}>Advanced</button>
</div>
```

- Two segmented buttons, ~28px tall, `--border` outline, active state uses `--brand-soft` background + `--brand` text.

**Simple table:**

| Visual prop | Value |
|---|---|
| Row | flex container, `gap: 12px`, vertical padding 10px, border-bottom `--border-subtle` |
| Agent column | `--text-1`, regular weight, 100px fixed width |
| Model picker | reuse the look of `ProviderForm` `<select>` (border `--border-default`, height ~32px, background transparent) |
| Class chip (right) | 22px tall pill, `--brand-soft` background, `--brand` text, 11px, monospace |

**Nudge (when writer.class ≠ reviser.class):**

```tsx
<div className="srp-nudge">
  ⚠ writer 与 reviser 选择了不同的 model class。文风可能漂移，G v1 Comparator 仍会触发 style.drift event。
</div>
```

- Inserts as a row between writer and reviser rows (NOT below the table).
- Background: `--brand-soft`, border-left 2px `--brand`, padding 8px 12px, `--text-2`, 12px.
- The ⚠ glyph is plain Unicode, NOT an emoji image; same gray text color as the rest of the line.

**"其他 7 agent 走 defaults" 提示：**

- Place below the defaults section.
- `--text-3`, 11px, italic.
- One paragraph, no list / no bullets.

**Conditional-routes hint (Simple view, when conditional routes exist):**

```tsx
<div className="srp-hint">这份 routing 包含高级 condition routing，simple view 仅展示 unconditional 部分。完整编辑请到 Advanced view。</div>
```

- Top of the page (above the toggle).
- `--surface-hover-subtle` background, `--border-subtle` border, padding 8px 12px, `--text-2`, 12px.

**Advanced route-list rows:**

| Visual prop | Value |
|---|---|
| Row container | `.srp-route-row`, card-like: border `--border-default`, border-radius 6px, padding 12px, gap 8px |
| Drag handle (`⋮⋮`) | left side, `--text-4`, 12px |
| Field grid | 2-column grid for "agent + when fields + model + provider + temp", `gap: 10px 14px` |
| Delete button | top-right corner, `.srp-route-delete`, `--text-4` → `--brand` on hover |

**Save / Reset buttons (footer):**

- Right-aligned row.
- Save: `.srp-save`, `--brand` background, white text, 32px tall.
- Reset: `.srp-reset`, transparent background, `--text-3` border + text.

### §6.2 ComposerRoutingChip

**Container:** absolute / relative-positioned at the very top of Composer body (above the chat textarea). Full width minus existing Composer padding.

```tsx
<div className="composer-routing">
  <button className="composer-routing-chip" onClick={...}>🛣 {summary}</button>
  {popover && <div className="composer-routing-pop">...</div>}
</div>
```

| Visual prop | Value |
|---|---|
| Chip height | ~24px |
| Chip font | 11–12px, `--text-3`, monospace for the body after `🛣` |
| Chip background | transparent (no fill) |
| Chip hover | `--surface-hover-subtle` background |
| Chip border | none by default; on hover add `1px solid --border-subtle` |
| Chip leading icon | `🛣` (plain Unicode emoji, ONLY exception to the no-emoji rule) |

**Popover:**

| Visual prop | Value |
|---|---|
| Position | absolute, top: 100% (drops below chip), left: 0, min-width: 260px |
| Background | `--surface-hover-strong` |
| Border | `--border-default`, border-radius 6px |
| Shadow | `0 4px 12px rgba(0,0,0,0.18)` |
| Row padding | 6px 12px |
| Row layout | `.composer-routing-pop-row` flex with agent name left (`--text-2`), model right (`--text-3`, monospace, ellipsis) |
| Footer link | `.crp-link`, full-width, padding 8px 12px, `--brand` text, border-top `--border-subtle`, hover `--surface-hover` |

**Summary text format** (per main spec §4.2):

- `routing: writer→opus · auditor→mini · N more` (when there are non-default overrides)
- `routing: all defaults (sonnet)` (when no overrides)
- Use `·` (middle dot, U+00B7), not `•` or `,`.

### §6.3 LogsPage router-decision filter

**Source filter chip:** add `Router decisions` alongside the existing source-filter chips. Match the existing chip idiom (do **not** introduce a new style).

**Event row rendering:**

```tsx
<div className="logs-row logs-row-router-decision">
  <span className="logs-time">14:23:05</span>
  <span className="logs-agent">writer</span>
  <span className="logs-conds">· chapterTag=climax · chapter=12</span>
  <span className="logs-arrow">→</span>
  <span className="logs-model">anthropic/claude-opus-4</span>
  <span className="logs-reason">(route #0 matched)</span>
</div>
```

| Span | Style |
|---|---|
| `.logs-time` | reuse existing, `--text-4`, monospace |
| `.logs-agent` | `--text-2`, regular, 12px |
| `.logs-conds` | `--text-3`, 11px, italic |
| `.logs-arrow` | `--text-4`, padding 0 6px |
| `.logs-model` | `--text-2`, monospace, 12px |
| `.logs-reason` | `--text-3`, 11px |

**Row hover + expand:** reuse existing `.logs-row:hover` and click-to-expand JSON behavior — do not introduce a new expander.

---

## §7 Test idiom

- Framework: vitest + @testing-library/react.
- File naming: `*.test.tsx` colocated with the component.
- Use `screen.getByRole(...)` / `screen.getByText(...)`. Never use `container.querySelector` unless the element has no semantic role.
- Stub `window.muses.routing.get / set / onUpdated` via a helper inside the test file (don't add a shared mock to the codebase for this).
- Do **not** add snapshot tests.
- Each test ≤ 20 lines body; mock setup factored out into a `stubWindow(cfg)` helper.

---

## §8 agy execution checklist (read before commit)

Before running `git add` / commit:

1. Visited `tokens.css` and `globals.css` and confirmed all referenced variables exist verbatim (no `--text-muted` / `--accent-*`).
2. New CSS class names follow §3 prefix rules.
3. No third-party UI lib added to package.json.
4. No emoji in copy except `🛣` and the `⚠` Unicode glyph in the nudge.
5. Chinese copy reads naturally (no AI-translated awkwardness — short, direct, Chinese-native). Technical terms (agent names, provider slugs) stay English.
6. Tests pass; typecheck 0 errors.
7. Commit message matches the one in the implementation plan (`docs/superpowers/plans/2026-05-28-p6-1-g-router.md`) exactly.

If any of 1-6 fails, fix in the same task before commit — do not leave for "follow-up".

---

## §9 Pointers — files to read once before starting any UI task

```
packages/desktop/renderer/src/styles/tokens.css
packages/desktop/renderer/src/styles/globals.css   (skim — focus on .prov-page / .set-prompts-page / .rs-chat-* / .logs-* blocks)
packages/desktop/renderer/src/components/settings/SettingsModal.tsx
packages/desktop/renderer/src/components/settings/SettingsLogsPage.tsx
packages/desktop/renderer/src/components/settings/ProviderForm.tsx
packages/desktop/renderer/src/components/right-sidebar/TranscriptDivision.tsx   (for .rs-chat-model byline idiom)
packages/desktop/renderer/src/components/right-sidebar/RsTabs.tsx               (if any inline tabs needed)
packages/desktop/preload/index.ts                                                (for window.muses.routing surface)
docs/superpowers/specs/2026-05-28-p6-1-g-router-design.md                        (main spec)
docs/superpowers/plans/2026-05-28-p6-1-g-router.md                               (implementation plan + verbatim code)
```
