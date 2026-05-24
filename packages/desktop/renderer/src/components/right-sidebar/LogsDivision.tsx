import { useLogs } from '../../hooks/use-logs'

export function LogsDivision() {
  const { lines, isLive } = useLogs()
  return (
    <div className="rs-logs">
      {!isLive && (
        <div
          className="rs-log-line rs-log-info"
          style={{ opacity: 0.6, fontStyle: 'italic' }}
        >
          <span className="rs-log-time">--:--:--</span>
          <span className="rs-log-level">info</span>
          <span className="rs-log-text">mock data · 等待 .swarm/decisions.jsonl…</span>
        </div>
      )}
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
