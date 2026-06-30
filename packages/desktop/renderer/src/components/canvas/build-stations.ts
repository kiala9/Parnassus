import type { ProgressStation } from './ProgressSection'

// Route-prediction station map (UI batch 2026-06-12, boss's 7 stations:
// 规划→写作（修订）→审计→审计结果→抽取→对账→完成). One row per station;
// transient awaiting_* phases light their owning station instead of
// rendering their own rows. Order = the post-rearrange pipeline truth
// (audit-first critical path: write → audit → verdict → post-processing).
// The revise loop does NOT append rows: it re-enters 写作 in place
// (ProgressSection relabels via returnLabel + plays the 打回 animation).
// Extraction/reconcile sit under the 后处理 divider per the boss ruling
// ("extraction phase 一律视为后处理").
//
// SP-C Ship 2: extracted from PipelineRunDrawer into this shared module so the
// cinema-console 放映券 ticket and the (Ship-3-retiring) drawer consume one
// source of truth — the 7-station stage math must never be copied into a
// second surface.
export function buildStations(state: {
  phase: string
  costByPhase?: Partial<Record<string, number>>
}): ProgressStation[] {
  const reviseTouched =
    state.phase === 'awaiting_revise'
    || state.phase === 'revising'
    || state.costByPhase?.awaiting_revise != null
    || state.costByPhase?.revising != null
  return [
    {
      id: 'plan',
      label: '规划',
      phases: ['awaiting_plan', 'planning', 'awaiting_plan_review'],
      jump: 'planning',
    },
    {
      id: 'write',
      label: '写作',
      returnLabel: '修订',
      // composing is writer prep — it lights this station, not its own row.
      phases: [
        'awaiting_compose',
        'composing',
        'awaiting_write',
        'writing',
        'awaiting_review',
        'awaiting_revise',
        'revising',
      ],
      jump: reviseTouched ? 'revising' : 'writing',
      // data-known 打回: a fresh mount mid-revise (or a completed run that
      // revised) still relabels 写作 → 修订 without observing the transition.
      ...(reviseTouched ? { returned: true } : {}),
    },
    { id: 'audit', label: '审计', phases: ['awaiting_audit', 'auditing'], jump: 'auditing' },
    {
      id: 'verdict',
      label: '审计结果',
      // gate phases — no transcript anchor, so no jump.
      phases: ['awaiting_decisions', 'awaiting_continuity_acceptance'],
    },
    {
      id: 'extract',
      label: '抽取',
      phases: ['awaiting_extract', 'extracting'],
      jump: 'extracting',
      postProcess: true,
    },
    {
      id: 'reconcile',
      label: '对账',
      phases: ['awaiting_reconcile', 'reconciling'],
      jump: 'reconciling',
      postProcess: true,
    },
    { id: 'done', label: '完成', phases: ['applying', 'completed'] },
  ]
}
