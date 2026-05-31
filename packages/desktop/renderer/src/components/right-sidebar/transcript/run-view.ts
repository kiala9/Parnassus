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
  return view
}
