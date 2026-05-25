import { useLogs } from '../../hooks/use-logs'

export function LogsDivision() {
  const { lines } = useLogs()
  if (lines.length === 0) {
    return (
      <div className="rs-logs rs-logs-empty">
        <p>活动开始后日志会在这里出现</p>
      </div>
    )
  }
  return (
    <div className="rs-logs">
      {lines.map((l, i) => (
        <div key={i} className={`rs-log-line rs-log-${l.level}`}>
          <span className="rs-log-time">{l.time}</span>
          <span className="rs-log-level">{l.level}</span>
          <span className="rs-log-text">{l.text}</span>
        </div>
      ))}
    </div>
  )
}
