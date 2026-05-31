import type { AuditReport, AuditIssue, RunArchiveEvent, RunMeta } from '@muses/writing-contracts'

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
  meta: { model?: string; tokens?: { prompt: number; completion: number }; cost?: number; durationMs?: number }
  running: boolean
}

export interface RunView {
  runId: string
  chapter: number
  status: 'running' | 'completed' | 'aborted' | 'errored'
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
  for (const ev of events) {
    switch (ev.type) {
      case 'stage-entered': {
        curIdx = ensureStage(ev.stage, ev.agent)
        break
      }
      case 'delta': {
        // bind to the current stage; lazily open one if none / stage changed
        if (curIdx < 0 || view.stages[curIdx]!.stage !== ev.stage) {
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
