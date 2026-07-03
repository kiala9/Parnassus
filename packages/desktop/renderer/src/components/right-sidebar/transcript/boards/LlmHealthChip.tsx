import {
  llmHealthStatusLabel,
  useLlmHealth,
  useRetryCountdown,
} from '../../../../hooks/use-llm-health.js'
import { IconRetry } from '../../../icons.js'

/**
 * LLM hardening T5, console surface: live retry status in the BoardStrip
 * trailing zone, e.g. `planner · 重试中 4s (2/5) · 429`.
 *
 * Renders ONLY while the latest llm.health transition for this book is
 * `retrying` (dead-control rule: no empty shell otherwise). Terminal
 * failures are already surfaced by the FaultTicker / status pill, and the
 * chip clears itself on the next ok/connecting transition.
 */
export function LlmHealthChip({ bookId }: { readonly bookId: string }) {
  const { latest } = useLlmHealth(bookId)
  const countdown = useRetryCountdown(latest)
  if (!latest || latest.state !== 'retrying') return null
  return (
    <span
      className="tx-llm-health"
      role="status"
      title={latest.reason ?? undefined}
    >
      <IconRetry size={11} />
      {latest.agent} · {llmHealthStatusLabel(latest, countdown)}
    </span>
  )
}
