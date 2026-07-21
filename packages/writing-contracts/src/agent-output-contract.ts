/**
 * Per-agent output contract — the single source for terminal sentinels,
 * post-sentinel settle windows, and per-agent wall-clock hard caps.
 *
 * Replaces three ad-hoc mappings that had to stay in sync by hand:
 * `terminalSentinelForAgent` (writing-core pi-runner, drives the settle
 * phase), `proseEndTagForAgent` (writing-agents base, drives length-
 * recovery salvage), and `HARD_CAPS_BY_AGENT` (writing-core request-watch).
 *
 * Semantics:
 * - `sentinel`: standalone `=== TAG ===` line that terminates the agent's
 *   prose output. Absent → no settle phase; the stream ends on provider
 *   done / hard cap only.
 * - `settleMs`: wall-clock window after the FIRST sentinel sighting before
 *   the stream is force-settled. 0 = stop on sighting (nothing legitimate
 *   follows the sentinel). Only meaningful alongside `sentinel`. The
 *   reviser's 15s is load-bearing: NOTES arrive up to 10s after
 *   REVISION_END (pinned by pi-runner tests) — do not lower it.
 * - `hardCapMs`: per-agent request ceiling (chapter-length generations get
 *   20min, mid-weight stages 10min, everything else 5min).
 * - `outputIdleMs`: optional streaming-only quiet ceiling. Non-empty
 *   `text_delta` / `thinking_delta` refresh it; `start` / tool events do
 *   not. Architect-only today — Writer and other agents must NOT inherit
 *   a generic pre-sentinel idle kill.
 */
export interface AgentOutputContract {
  readonly sentinel?: string;
  readonly settleMs?: number;
  readonly hardCapMs: number;
  /** Streaming-only; omitted agents have no output-idle deadline. */
  readonly outputIdleMs?: number;
}

const HARD_CAP_20_MIN = 1_200_000;
const HARD_CAP_10_MIN = 600_000;
const HARD_CAP_DEFAULT_5_MIN = 300_000;
const OUTPUT_IDLE_5_MIN = 300_000;

const AGENT_OUTPUT_CONTRACTS: Record<string, AgentOutputContract> = {
  architect: { hardCapMs: HARD_CAP_20_MIN, outputIdleMs: OUTPUT_IDLE_5_MIN },
  writer: { sentinel: "CHAPTER_END", settleMs: 0, hardCapMs: HARD_CAP_20_MIN },
  planner: { sentinel: "PLAN_END", settleMs: 0, hardCapMs: HARD_CAP_20_MIN },
  reviser: {
    sentinel: "REVISION_END",
    settleMs: 15_000,
    hardCapMs: HARD_CAP_10_MIN,
  },
  auditor: { hardCapMs: HARD_CAP_10_MIN },
  extractor: { hardCapMs: HARD_CAP_10_MIN },
  reconciler: { hardCapMs: HARD_CAP_10_MIN },
};

const DEFAULT_OUTPUT_CONTRACT: AgentOutputContract = {
  hardCapMs: HARD_CAP_DEFAULT_5_MIN,
};

export function agentOutputContract(agent: string): AgentOutputContract {
  return AGENT_OUTPUT_CONTRACTS[agent] ?? DEFAULT_OUTPUT_CONTRACT;
}
