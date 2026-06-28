# SP-A · Card-System Foundation (additive token landing + atom production)

> **Sub-project**: SP-A of the *card-system consolidation* program (`2026-06-23-card-system-consolidation.html`).
> **Status**: design ratified (brainstorm + 2 adversarial review rounds) — ready for `writing-plans`.
> **North star**: 一套 shell · 一层 token · 一组原子;**统合 ≠ 推平**(统一底座,各卡保留独有形态)。
> **Scope one-liner**: land the shared token layer + produce the new shared atoms, **strictly additive = zero-visual**, independently shippable. **All value-convergence and consumer migration are OUT → SP-J.**
> **Provenance**: `cadence/streaming/2026-06-28-card-system-consolidation.md` E1–E9 (scope, current-state audit, decomposition, the 3 foundation decisions, and the round-2 ten-path zero-visual verification).

---

## 1. Goal & guarantee

SP-A lays the foundation every other card-system sub-project (SP-B…SP-I) consumes — the token layer and the shared atoms — **without changing a single rendered pixel of the current app**.

**The zero-visual guarantee is the load-bearing contract of this sub-project.** It was adversarially verified along ten independent paths (4 cross-harness reviewers + a 5-verifier code-grounded workflow + author self-check), result: HOLDS, zero fatal, zero misclassified, zero over-deferred. The guarantee rests on two structural facts:

1. **Token landing is additive** — promoting `--card-*` to `:root` preserves identical computed values (alias chains resolve against tree-uniform root tokens, both themes); new tokens (`--status-*`, `--glass-bg-notify`) have **zero shipped-code consumers**.
2. **Atom production is unconsumed** — `c-selectable-item` and `card-badge` are brand-new classes with **zero existing references in `packages/`** (only standalone `designs/` mocks reference them, and those don't import the renderer CSS).

If implementation honors the acceptance conditions in §6, the guarantee holds. **The moment implementation does any value-convergence, consumer migration, or removal beyond what §3–§4 list, the guarantee breaks** — those belong to SP-J.

---

## 2. Where SP-A sits (program map)

```
SP-A 地基 (this spec — additive, zero-visual)
 ├─ gate stream:   SP-B → SP-C → SP-D → SP-E (rollout A)
 ├─ surfaces:      SP-F · SP-G · SP-H · SP-I  (parallel, consume the foundation)
 └─ SP-J 视觉规范化 (value-convergence + ALL consumer migration; screenshot acceptance)
```

SP-A unblocks everything downstream and ships on its own (no screenshot gate, because nothing visual changes).

---

## 3. Token contract (`tokens.css`)

All new tokens land in `tokens.css`. **Add-only — do not remove or dedupe anything in this sub-project** (dedupe/cleanup → SP-J). Theme behavior relies on the existing root-level theming model: `data-theme` lives on `<html>`/`:root`, so a `:root` alias to a theme-scoped variable substitutes against that same root element's active value and resolves per-theme (precedent: `--audit-info: var(--text-3)` at `tokens.css:30`).

> ⚠️ **Documented assumption** (latent fragility, not a current bug): a custom property's `var()` is substituted **at its declaring element** (here `:root`), and yields the active-theme value **only because theme switching is root-level**. If a future refactor moves `data-theme` onto a descendant wrapper, bare-`:root` aliases would freeze to the dark value. Note this in code comments next to the new aliases.

### 3.1 `--card-*` shell (promote to `:root`)

Promote the 8 `--card-*` tokens currently defined only in `.agk-board` (`p1-additions.css:3252-3259`) up to `tokens.css :root`. Values are unchanged.

| token | value | block |
|---|---|---|
| `--card-bg` | `var(--color-panel)` | `:root, [data-theme="dark"]` + `[data-theme="light"]` (alias resolves per-theme) |
| `--card-bg-inset` | `var(--color-panel-muted)` | per-theme |
| `--card-border` | `var(--border-default)` | per-theme |
| `--card-radius` | `var(--r-lg)` (12px) | `:root` shared (alias to theme-invariant `--r-lg`) |
| `--card-radius-inline` | `var(--r-md)` (8px) | `:root` shared |
| `--card-shadow` | `var(--shadow-sm)` | per-theme |
| `--card-pad` | `14px` (raw) | **`:root` shared block** (theme-invariant raw value — MUST NOT live only in a theme block, or the other theme loses it) |
| `--card-rail-w` | `3px` (raw) | **`:root` shared block** |

Simplest correct rule: **put all 8 in the `:root` shared block** (alias RHS resolve at use-site regardless; raw values are theme-invariant). This is the recommended landing.

> 📌 **Forward-looking note (write into the spec/code comment)**: of these 8, only **3 are consumed today** — `--card-radius`, `--card-pad`, `--card-rail-w` (all on `.agk-card` at `p1-additions.css:3342/3348/3349/3360`, structurally always inside `.agk-board`). The other **5** (`--card-bg`, `--card-bg-inset`, `--card-border`, `--card-radius-inline`, `--card-shadow`) have **zero consumers anywhere** — they are landed for future card-system consumers. A verifier checking "`--card-bg` changed nothing visible" is seeing expected behavior, not a bug.

`.agk-card` keeps reading the same values (now from `:root` instead of the `.agk-board` ancestor — identical). Promotion is a `MOVE` (definitions go to `:root`; the `.agk-board {}` rule keeps its layout props like `display:grid`). No third-party defines or overrides `--card-*` (verified repo-wide).

### 3.2 `--status-*` semantic layer (NEW, theme-aware aliases)

New family — the global *status / lifecycle* color axis. **Distinct from the audit-severity axis** (`--audit-block/warn/info`): the two axes must never be merged even though `fail` and `block` are both red — they carry different meaning (status lives on the badge; severity lives on the gem-dot).

| token | definition |
|---|---|
| `--status-success` | `var(--accent-green)` (dark `#10b981` / light `#059669`) |
| `--status-fail` | `var(--accent-red)` (dark `#ef4444` / light `#dc2626`) |
| `--status-warn` | `var(--accent-amber)` (dark `#f59e0b` / light `#d97706`) |
| `--status-info` | `var(--accent-blue)` (dark `#3b82f6` / light `#2563eb`) |
| `--status-neutral` | `var(--text-4)` |
| `--status-success-soft` | `color-mix(in srgb, var(--status-success) 13%, transparent)` |
| `--status-fail-soft` | `color-mix(in srgb, var(--status-fail) 13%, transparent)` |
| `--status-warn-soft` | `color-mix(in srgb, var(--status-warn) 14%, transparent)` |
| `--status-info-soft` | `color-mix(in srgb, var(--status-info) 14%, transparent)` |
| `--status-neutral-soft` | `color-mix(in srgb, var(--status-neutral) 14%, transparent)` |

**`-soft` variants derive from `--status-*` via `color-mix`** (NOT directly from `--accent-*`, and NOT hardcoded `rgba`). Rationale: if the status axis ever diverges from the accent axis, `-soft` follows automatically; and `color-mix(alias, …)` stays theme-aware (a hardcoded `rgba(16,185,129,…)` would be a dark-green alpha wrong on the light background). `--ow-status-*` (workshop palette, 72 consumers) is **untouched** — a deliberately separate, calmer workshop status axis (documented coexistence, not a consolidation failure; converging it → optional future cleanup).

### 3.3 `--glass-bg-notify` (NEW additive variant)

A background-color variant for the dynamic-island notification (consumed later in SP-C). **It carries no blur** — `backdrop-filter: blur(…)` is a separate property applied at the consumer, never part of `--glass-bg`.

- **SP-A default (recommended, minor decision §7)**: land the name aliased to the current `--glass-bg` per theme (`--glass-bg-notify: var(--glass-bg)`), so it exists and is inert; SP-C tunes the actual translucency/values when the surface is built. Alternative: bake the intended values now (more translucent variant) — defer to spec-review.

---

## 4. Atom contract (`globals.css`)

New atoms live in **`globals.css`** (the project's atom source-of-truth; `engaged-cards.css:1-8` documents that atoms stay in globals, and `engaged-cards.css` imports last). Both atoms are **new classes with zero existing consumers → zero-visual on the current app**.

### 4.1 `c-selectable-item`

The unified selectable list-item (per the canonical mock `designs/picker-codesign/transcript-boards-cinema.html`). Markup contract:

```html
<div class="c-selectable-item [is-selected] [c-selectable-item--cinema]">
  <input type="checkbox" class="rev-pick-box c-selectable-checkbox" />
  <div class="c-selectable-item-content">
    <div class="c-selectable-item-header">
      <span class="sevdot block|warn|info"></span>      <!-- severity = gem-dot atom -->
      <span class="c-selectable-tag --brand|--danger|--warning|--info">…</span>
      <span class="c-selectable-title">…</span>
      <span class="c-selectable-meta [--required]">…</span>
    </div>
    <div class="c-selectable-desc">…</div>
  </div>
</div>
```

**Reuse list (reference, do NOT re-define):**
- **Checkbox** → reuse the shipped `.rev-pick-box` atom (`globals.css:3449-3469`). Its *visual* is fully self-contained (own `appearance:none`/size/border/bg/box-shadow/`:checked` SVG check). `.c-selectable-checkbox` is a **semantic hook only — it must NOT carry duplicate checkbox styling**. (`.rev-pick-box` is a revise-era name; renaming it to a neutral atom is a noted cleanup → SP-J, not done here.)
- **Severity** → reuse the shipped gem-dot atom `.rs-editor-eye-severity-dot-*` (`globals.css:1537-1554`, `--audit-block/warn/info` axis). The selectable carries severity via the dot, **never via a tinted row background** (no new severity-surface token).
- **Selection state** → `.is-selected` → `border-color: var(--brand)` + `background: var(--brand-soft)`; the checkbox's `:checked` styling already paints coral fill + white check + ring. `--cinema` modifier (issue-picker only) adds the gold edge + glow.
- **Tokens consumed**: `--audit-block/warn/info`, `--brand`, `--brand-soft`, `--color-panel`, `--border-default`, `--r-md`. All already exist.

**c-selectable-item MUST define its OWN layout** (`display:grid`/`flex` + gaps). It cannot rely on `.rev-pick-row`'s grid (the checkbox atom is style-self-contained but `.rev-pick-row` provides the *row layout* — and `.rev-pick-row` is itself double-defined in `globals.css:3429` + `engaged-cards.css:681`, an import-order fragility that SP-A must not depend on; consolidating that double-def → SP-J).

### 4.2 `card-badge`

New status-badge atom (replaces, later, the scattered per-component pills). Colored from `--status-*`. New class, zero consumers in SP-A.

```html
<span class="card-badge card-badge--success|--fail|--warn|--info|--neutral">…</span>
```

Each modifier: text/border from `--status-X`, background from `--status-X-soft`.

**Proposed taxonomy** (spec-review to ratify — minor decision §7). The unified badge is meant to absorb pills currently spread across 6 components (`ToolCallCard`, `EditProposalPanel`, `StagedReviewPanel`, `EditOpCard`, `ReviewBoard`, `BookshelfCard`). Status domains it must cover:

| domain | example states | maps to |
|---|---|---|
| operation lifecycle | applied / skipped / reverted / rejected / failed / conflict | success / neutral / neutral / fail / fail / warn |
| audit outcome | pass / done | success / success |
| plan status | approved / stale / pending | success / neutral / info |
| archive/book | 已存档 / 已应用 / 已完成 / 已过期 | neutral / success / success / neutral |

> The actual consumer migration (rewriting those 6 components onto `.card-badge`) is **OUT → SP-J**. SP-A only ships the atom + this taxonomy.

### 4.3 Dot two-axis convention (documentation only)

SP-A **documents** the two-axis dot rule and **produces no new dot class, migrates nothing**:
- **gem-dot** (`.rs-editor-eye-severity-dot-*`, `--audit-*`) = audit-severity axis (exists; keep).
- **status-dot** (future, `--status-*`) = status axis — the eventual generalization of `.agk-col-dot`.

`.agk-col-dot` is **left untouched** (it reads `--ow-status-*`, a namespace SP-A doesn't change → byte-identical). The status-dot atom and the `.agk-col-dot → status-dot` migration are **OUT → SP-J**. When built there, name it `c-status-dot` (NOT a bare `.status-dot` — the repo already has `ow-ch-status-dot` / `prov-status-dot`, and a bare name pollutes grep/codemod/taxonomy).

---

## 5. What is explicitly OUT → SP-J (视觉规范化)

Everything that changes pixels or migrates a consumer is deferred to a dedicated visual-normalization sub-project with screenshot acceptance:

- radius convergence (`10/14px → --r-*`; the `--r-*` scale has no 10/14, so this is a ±2px visual change — and tokenizing `--r-10/--r-14` is explicitly **not** done, as it would entrench the off-scale values the convergence aims to remove).
- blur unification (4 / 18 / 22px are three distinct intents; no single `--glass-blur` value fits).
- glass convergence (`--glass-* ↔ --kb-*` — they differ in light theme: e.g. `--glass-bg` light `rgba(255,255,255,0.40)` vs `--kb-glass` light `0.55`).
- hardcoded green → `--status-success` replacement (light theme would normalize `#10b981→#059669`; plus the audit-dimension greens in `engaged-cards.css` are theme-invariant by design and stay hardcoded).
- 3px rail unification (`ChapterCard` review-state is currently 2.5px).
- **ALL consumer migration**: `ReviseGate → c-selectable`, the 6-component pills `→ card-badge`, `.agk-col-dot → c-status-dot`, and the `.rev-pick-row` / `.rev-pick-box` rename + double-def cleanup.

---

## 6. Acceptance & testing

Zero-visual is proven structurally (no consumer touched) + by three tests:

- **A · No-consumer assertion** — exact grep/assert that `packages/` contains **no shipped consumer** of `c-selectable` / `card-badge` / `--status-` / `glass-bg-notify` *other than the new atom/token definitions themselves*. (Guards against accidental adoption sneaking into SP-A.)
- **B · All-imported-CSS token guard** — extend the existing `workshop-tokens.guard.test.ts` (which today only scans ~5 sheets / `workshop.css`) to cover every imported stylesheet, so new tokens are validated everywhere they could resolve.
- **C · `.agk-card` computed-style before/after** — assert `.agk-card` `border-radius` / `padding` / `padding-left` / rail `width` are **identical** in both `dark` and `light` themes before vs after promoting `--card-*` to `:root`.

Plus: `pnpm typecheck` clean; existing `boards` / atom test suites regress green; `--ow-status-*` (72 consumers) and `.agk-col-dot` untouched ⇒ no collateral regression.

**Acceptance condition (the guarantee):** SP-A is "done" only if A/B/C pass AND the diff contains *no* value-convergence, *no* consumer migration, *no* removal beyond the `--card-*` promotion. Any of those ⇒ it's SP-J work and must not ride in SP-A.

---

## 7. Open decisions for spec-review (minor; defaults chosen, non-blocking)

1. **`--glass-bg-notify` value** — default: land aliased to `--glass-bg` (inert), SP-C tunes. Alternative: bake the translucent values now.
2. **`card-badge` taxonomy** — default: ship the atom + the §4.2 *proposed* taxonomy as doc; freeze the modifier API at spec-review. Alternative: freeze now.
3. **`--card-*` surface** — default: land all 8 (complete shell) with the forward-looking note. Alternative: land only the 3 consumed.

None affect the zero-visual guarantee.

---

## 8. Decision log / provenance

| # | decision | source |
|---|---|---|
| scope | UI overhaul this round = the `2026-06-23-card-system-consolidation` spec + supporting docs | E1 |
| program | 9 sub-projects (SP-A…SP-I) + SP-J; SP-A first | E5, E8 |
| Q1 | `--status-*` = new independent family aliasing `--accent-*`/`--text-4` (not `--ow-status-*`) | E6 |
| Q2 | c-selectable severity = gem-dot + coral selection (no tinted row bg) | E6 |
| Q3 | glass/dot "收两套" = unify implementation, keep two axes → resolved to: defer dot/glass convergence to SP-J; SP-A only lands `--glass-bg-notify` + dot *convention* | E6 → E7 → E8 |
| boundary | SP-A = pure additive token landing + atom production (zero-visual); all value-convergence + migration → SP-J | E8 |
| verification | zero-visual HOLDS — 10 independent paths, zero fatal | E9 (momo/puma/rina/gino + workflow `wyr96v82d`) |

Round-1 findings (Batch1-not-zero-visual, ordering, dot, c-selectable/card-badge over-scope, theme-aware, atom source-of-truth) and round-2 hardening (add-only, checkbox-style-reuse-own-layout, soft-via-color-mix, raw-value tokens in `:root` shared, atoms in globals, the 3 acceptance tests, wording fixes) are all folded above.
