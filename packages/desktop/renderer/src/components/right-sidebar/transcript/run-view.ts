import type {
  AuditReport,
  AuditIssue,
  RunArchiveEvent,
  RunMeta,
  RunStagedInfo,
} from '@muses/writing-contracts'

/**
 * The PipelinePhase values that actually run an agent and produce streamed
 * text. Every other phase (the `awaiting_*` gates plus `applying` /
 * `completed` / `idle` / `failed`) is a no-content transition: the main
 * process and the live hook both emit a stage-entered for them, but they
 * never stream a delta. We skip them here so the transcript shows a stage
 * block per real agent run instead of a wall of empty gate blocks.
 *
 * Shared so the canvas progress-jump (ProgressSection / PipelineRunDrawer)
 * can mark only these rows as jumpable — those are the only phases with a
 * transcript anchor to scroll to.
 */
export const CONTENT_PHASES: ReadonlySet<string> = new Set([
  'planning',
  'composing',
  'writing',
  'extracting',
  'reconciling',
  'auditing',
  'revising',
])

export interface AnchoredIssue {
  issue: AuditIssue
  line?: number // 1-based into the bound stage's textLines
}

export interface StageView {
  stage: string
  agent: string
  anchorId: string
  textLines: string[]
  hasThinking: boolean
  thinkingTokens: number
  audit?: AuditReport
  inlineIssues: AnchoredIssue[]
  meta: { model?: string | undefined; tokens?: { prompt: number; completion: number } | undefined; cost?: number | undefined; durationMs?: number | undefined }
  running: boolean
}

export interface RunView {
  runId: string
  chapter: number
  status: RunMeta['status']
  staged?: RunStagedInfo
  recordingComplete: boolean
  stages: StageView[]
  totals: {
    model?: string
    tokens?: { prompt: number; completion: number }
    cost?: number
    issues: { block: number; warn: number; info: number }
  }
  unplacedIssues: AnchoredIssue[]
}

export function reduceRunEvents(events: readonly RunArchiveEvent[], meta: RunMeta): RunView {
  const view: RunView = {
    runId: meta.runId,
    chapter: meta.chapter,
    status: meta.status,
    ...(meta.status !== 'purged' && meta.staged ? { staged: meta.staged } : {}),
    recordingComplete: meta.recordingComplete,
    stages: [],
    totals: { issues: { block: 0, warn: 0, info: 0 } },
    unplacedIssues: [],
  }
  // text buffer per stage index (joined, split to lines at the end)
  const textBuf = new Map<number, string>()

  const ensureStage = (stage: string, agent: string): number => {
    // Reuse the last open stage with the same name if it's still the tail;
    // otherwise open a new StageView. Each stage-entered always opens a fresh one.
    const idx = view.stages.length
    view.stages.push({
      stage,
      agent,
      anchorId: `stage-${stage}-${idx}`,
      textLines: [],
      hasThinking: false,
      thinkingTokens: 0,
      inlineIssues: [],
      meta: {},
      running: true,
    })
    return idx
  }

  let curIdx = -1
  let tombstoned = meta.status === 'purged'
  for (const ev of events) {
    switch (ev.type) {
      case 'stage-entered': {
        // Only content phases produce streamed text. Gate / non-content
        // phases (awaiting_*, applying, completed, idle, failed) emit a
        // stage-entered too, but never a delta — skip them so the
        // transcript isn't padded with empty stage blocks.
        if (!CONTENT_PHASES.has(ev.stage)) break
        curIdx = ensureStage(ev.stage, ev.agent)
        break
      }
      case 'delta': {
        // Bind to the current stage; open a new one if none, the phase changed,
        // or the AGENT changed within the same phase. The last case keeps the
        // common auditor and the continuity sidecar (both phase 'auditing',
        // agents 'auditor' vs 'auditor-consistency') as separate capsules so
        // continuity reasoning never stacks onto the finished common audit.
        const cur = curIdx >= 0 ? view.stages[curIdx]! : undefined
        if (!cur || cur.stage !== ev.stage || cur.agent !== ev.agent) {
          curIdx = ensureStage(ev.stage, ev.agent)
        }
        if (ev.kind === 'text') {
          textBuf.set(curIdx, (textBuf.get(curIdx) ?? '') + ev.text)
        } else {
          const s = view.stages[curIdx]!
          s.hasThinking = true
          s.thinkingTokens += ev.text.length
        }
        break
      }
      case 'stage-exited': {
        // attach meta to the most recent stage matching this name that is running
        const s = [...view.stages].reverse().find((x) => x.stage === ev.stage && x.running)
        if (s) {
          s.running = false
          s.meta = {
            model: ev.model,
            tokens: ev.tokens,
            cost: ev.cost,
            durationMs: undefined,
          }
        }
        break
      }
      case 'audit-report': {
        // Attach to the common auditor stage (agent 'auditor'), NOT just the
        // last auditing stage — the continuity sidecar ('auditor-consistency')
        // is also phase 'auditing', and must not inherit the common report's
        // "已完成" while its own reasoning is still streaming.
        const auditStage = [...view.stages]
          .reverse()
          .find((s) => s.stage === 'auditing' && s.agent === 'auditor')
        if (auditStage) auditStage.audit = ev.report
        // bind issues to the most recent preceding writer/reviser stage (D12).
        // Resolve text lines NOW so out-of-range checks work even before the
        // final textBuf flush (the audited stage's text is already complete).
        const audited = [...view.stages].reverse().find(
          (s) => s.stage === 'writing' || s.stage === 'revising',
        )
        const auditedLineCount = audited
          ? (textBuf.get(view.stages.indexOf(audited)) ?? '').replace(/\n$/, '').split('\n').length
          : 0
        for (const issue of ev.report.issues) {
          // tally severity
          view.totals.issues[issue.severity] += 1
          const line = issue.anchor?.line
          const placeable =
            audited != null &&
            issue.anchor != null &&
            issue.anchor.matchQuality !== 'none' &&
            line != null &&
            line >= 1 &&
            line <= auditedLineCount
          if (placeable) {
            audited!.inlineIssues.push({ issue, line })
          } else {
            view.unplacedIssues.push({ issue, ...(line != null ? { line } : {}) })
          }
        }
        break
      }
      case 'run-staged': {
        if (tombstoned) break
        view.status = 'staged'
        view.staged = {
          reason: ev.reason,
          phase: ev.phase,
          ...(ev.message !== undefined ? { message: ev.message } : {}),
          recoverable: ev.recoverable,
          availableActions: ev.availableActions,
        }
        break
      }
      case 'run-purged': {
        tombstoned = true
        view.status = 'purged'
        delete view.staged
        break
      }
      case 'run-ended': {
        if (tombstoned) break
        view.status = ev.terminated
        if (ev.terminated === 'purged') {
          tombstoned = true
          delete view.staged
        }
        view.totals.tokens = ev.totals.tokens
        view.totals.cost = ev.totals.cost
        break
      }
      default:
        break
    }
  }

  // finalize text buffers → lines
  for (const [idx, buf] of textBuf) {
    view.stages[idx]!.textLines = buf.replace(/\n$/, '').split('\n')
  }
  return view
}
