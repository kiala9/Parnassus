import { HISTORY, type HistoryItem } from '../../mock-data'

export interface SessionHistoryDivisionProps {
  history?: HistoryItem[]
}

export function SessionHistoryDivision({ history = HISTORY }: SessionHistoryDivisionProps) {
  return (
    <ul className="rs-history">
      {history.map((it, i) => (
        <li
          key={i}
          className={`rs-history-item${it.active ? ' rs-history-active' : ''}`}
        >
          <span className="rs-history-time">{it.time}</span>
          <span className="rs-history-title">{it.title}</span>
        </li>
      ))}
    </ul>
  )
}
