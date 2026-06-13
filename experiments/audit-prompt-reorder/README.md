# audit-prompt-reorder — detection-rate regression harness (Task 7, merge gate)

Audit Token Economy v1 spec §6. Compares the OLD auditor prompt shape
(per-module system prompts, chapter re-sent per module) against the NEW
shape (unified framework system + stable-first shared bundle + module
tail) on real 《夜枭》 chapters, with four-class token accounting riding
along as the savings measurement.

**Status: harness + faux dry-run validated. The real-API run spends real
money and is boss/Opus-assisted — do NOT run it autonomously.**

## Protocol

1. **Pin the old shape**: create a second worktree at the Task-4 tip
   (commit `d777bc36` — the last commit before the prompt restructure):

   ```
   git worktree add ../audit-shape-old d777bc36
   cd ../audit-shape-old && pnpm install && pnpm -r build
   ```

2. **Build the new shape**: in THIS worktree, `pnpm -r build`.

3. **Run both sides** (same chapters, same model, 2 runs per side to band
   LLM variance; `MUSES_API_KEY` from env):

   ```
   # in the OLD worktree
   node experiments/audit-prompt-reorder/run_audit_shapes.mjs \
     --book <夜枭 root> --chapters <list> --runs 2 --label old \
     --out <shared>/results-old --model gpt-5.5

   # in THIS worktree
   node experiments/audit-prompt-reorder/run_audit_shapes.mjs \
     --book <夜枭 root> --chapters <list> --runs 2 --label new \
     --out <shared>/results-new --model gpt-5.5
   ```

   Note: the old worktree predates this harness — copy
   `run_audit_shapes.mjs` into it unchanged (it only consumes the built
   dist packages, whose auditor still has the old prompt shape there).

4. **Compare**:

   ```
   node experiments/audit-prompt-reorder/compare_shapes.mjs \
     --old <shared>/results-old --new <shared>/results-new \
     --out experiments/audit-prompt-reorder/report/comparison.md
   ```

## Acceptance (spec §6 — merge gate)

- Per module: **no systematic block/warn drop** (count + dimension
  overlap; the comparison flags any module where new hard detections fall
  below half of old). `info` drift is reported, non-blocking.
- The diff report is reviewed by boss/Opus before the branch merges
  anywhere.
- Side benefit: the four-class token table is the first measured
  old-vs-new savings number, replacing the spec's 45–70% estimate.

## Component 5 v4 note (2026-06-12)

The streaming-watchdog rework (spec §7.1) reshaped the chapter workflow —
on normal chapters extraction now runs round-1 in parallel with the audit
and is incrementally maintained by reconciler-watchdog; the post-accept
extraction segment survives only as the 大CA-chapter shape / repair lane.
**This harness is unaffected**: it audits prompt shape by invoking the
auditor directly (no workflow), and both comparison sides predate/postdate
only the prompt restructure. The measured savings tables remain valid; the
per-chapter call-count arithmetic in the spec changes (reconciler full
calls mostly replaced by memo-sized watchdog increments), which the
harness never measured.

## Stagger / cache caveats (learned from the 2026-06-12 real run)

- **The stagger gate is anthropic-messages-only since 2026-06-12.** The
  cold-force run (fresh chapters 4-5, `--stagger force`, DeepSeek) proved
  auto-cache providers build entries *asynchronously*: modules 2-5 missed
  the bundle module 1 had just written (per-chapter cacheRead = exactly
  4×640 = the cross-chapter shared header, none of the 4.3K bundle), while
  re-runs ≥5 min later hit ~99%. So staggering on auto-cache transports
  pays one module-call of latency for nothing, and the product gate now
  also requires `pricing.api === 'anthropic-messages'` (explicit
  breakpoints are hittable as soon as call 1 completes). `--stagger force`
  pretends an anthropic route so the dispatch path itself stays testable
  anywhere. Also note the gate keys on pi-ai's model catalog pricing:
  models the catalog doesn't know (e.g. `deepseek-v4-flash` on pi-ai
  0.74.2) resolve to zero cost and the gate stays closed regardless — the
  run log prints `[stagger] … ENGAGED/OFF` so neither cause can hide.
  (Old shape has per-module system prompts at position 0, so it has no
  intra-audit sharing to lose — `--stagger` is a no-op there in practice.)
- **Provider-side prefix caches persist across runs and labels.** A second
  invocation of the same chapters arrives warm (the 2026-06-12 `-b` labels
  ran at ~99% cacheRead on both shapes). For clean cold-start numbers use
  chapters that haven't been sent to the provider recently; warm-run
  numbers are still useful as the cross-round ceiling.

## Inputs & fairness notes

- chapterText = snapshot(N).text; truth = snapshot(N-1).truth (pre-chapter
  approved canon); memo defaults to empty (sparse memo is legal) and is
  **identical on both sides**, so the A/B stays fair — pass real memos via
  `--memo-dir <dir>/NNNN.md` when available.
- `--dry-run` swaps in a faux runtime (zero spend) to validate plumbing;
  validated against `test-fixtures` (chapters 2,3 → 5 module calls each,
  four-class totals recorded).
- Result dirs (`results-*/`) and real reports stay out of git noise — only
  the harness, this README and the final reviewed `report/comparison.md`
  belong in the repo.
