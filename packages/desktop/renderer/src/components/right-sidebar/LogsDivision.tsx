import { useLogs } from '../../hooks/use-logs'
import type { LogLine } from '../../../../shared/ipc-contract'

function formatCost(cost: number | undefined): string {
  if (cost === undefined) return '—'
  return '$' + cost.toFixed(4)
}

function compactStatus(line: Extract<LogLine, { kind: 'llm-call' }>): string {
  const status = line.status
  const reason = line.stopReason ?? line.errorMessage
  if ((status === undefined || status === 'success') && reason === undefined) {
    return ''
  }
  return [status, reason].filter(Boolean).join(' · ')
}

function LlmCallRow({ line }: { line: Extract<LogLine, { kind: 'llm-call' }> }) {
  const tokens = line.tokens
    ? `${line.tokens.prompt}↑/${line.tokens.completion}↓`
    : '—'
  // Display model as "modelSlug" only (drop providerId prefix for compactness).
  const modelDisplay = line.model.split('::')[1] ?? line.model
  const status = compactStatus(line)
  return (
    <div className="rs-log-line rs-log-llm-row" role="row">
      <span className="rs-log-time" role="cell">{line.time}</span>
      <span className="rs-log-agent" role="cell">{line.agent}</span>
      <span className="rs-log-model" role="cell" title={line.model}>{modelDisplay}</span>
      <span className="rs-log-tokens" role="cell">{tokens}</span>
      <span className="rs-log-cost" role="cell">{formatCost(line.cost)}</span>
      {status && <span className="rs-log-status" role="cell">{status}</span>}
    </div>
  )
}

function TextRow({ line }: { line: Extract<LogLine, { kind: 'text' }> }) {
  return (
    <div className={`rs-log-line rs-log-text-row rs-log-${line.level}`}>
      <span className="rs-log-time">{line.time}</span>
      <span className="rs-log-level">{line.level}</span>
      <span className="rs-log-text">{line.text}</span>
    </div>
  )
}

export function LogsDivision() {
  const { lines } = useLogs()
  if (lines.length === 0) {
    return (
      <div className="rs-logs rs-logs-empty">
        <p>活动开始后日志会在这里出现</p>
      </div>
    )
  }
  // Footer aggregate: only sum llm-call rows that have a numeric cost.
  const totalCost = lines.reduce((sum, l) => {
    if (l.kind === 'llm-call' && l.cost !== undefined) return sum + l.cost
    return sum
  }, 0)
  // Show footer only when at least one llm-call row with a defined cost is
  // present (otherwise it would always read $0.0000 for pure-text streams).
  const showFooter = lines.some((l) => l.kind === 'llm-call' && l.cost !== undefined)

  return (
    <div className="rs-logs">
      {lines.map((l, i) =>
        l.kind === 'llm-call' ? (
          <LlmCallRow key={i} line={l} />
        ) : (
          <TextRow key={i} line={l} />
        ),
      )}
      {showFooter && (
        <div className="rs-log-footer">
          <span className="rs-log-footer-label">总计</span>
          <span className="rs-log-footer-cost">${totalCost.toFixed(4)}</span>
        </div>
      )}
    </div>
  )
}
