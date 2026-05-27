/**
 * P5-4 T8 — gated live test scaffold
 *
 * Confirms that real pi-ai `usage.cost.total` round-trips end-to-end:
 *   pi-runner → AgentRuntime.stream → session-handlers
 *   runStreamingChatTurn → finalizePendingAssistant →
 *   ChatMessage.cost + SessionEvent.detail.cost (atomic)
 *
 * **Skipped by default.** This test requires:
 *   - `RUN_LIVE_TESTS=1`
 *   - A real OpenAI API key in the environment (whichever env var
 *     existing ProviderProfile auto-binds to — e.g. `PI_AI_OPENAI_KEY`
 *     or `OPENAI_API_KEY` depending on preset config).
 *
 * Budget: target `gpt-4o-mini`, max_tokens 16, expected spend < $0.001 per run.
 *
 * **NOT WIRED YET** — this is a stub. The mocked equivalent
 * (session-handlers.test.ts) already proves the contract under
 * mocked-runtime conditions. Activate this stub when a real
 * `gpt-4o-mini` -bound provider profile + live env are available,
 * filling in the runtime wiring per the project's existing live-test
 * convention (no canonical convention exists at P5-4 ship time).
 */
import { describe, it } from 'vitest'

const RUN_LIVE = process.env.RUN_LIVE_TESTS === '1'

describe('P5-4 live cost round-trip (env-gated)', () => {
  it.skipIf(!RUN_LIVE)(
    'persists real usage.cost.total to ChatMessage.cost AND SessionEvent.detail.cost',
    async () => {
      // STUB. Activate by wiring:
      //   1. real SessionStore with temp dir scratch root
      //   2. real pipelineHost.buildAgentRuntime returning the pi-ai
      //      OpenAI provider bound to gpt-4o-mini
      //   3. wireSessionHandlers + invoke session:append-message with a
      //      one-word prompt
      //   4. assert resulting persisted assistant.cost > 0, < $0.001,
      //      and === SessionEvent.detail.cost
      //
      // Until then, this body is a placeholder and the test only
      // exercises the skip-gate logic.
      // eslint-disable-next-line no-console
      console.log('[P5-4 live] activated; implement before relying.')
    },
    30_000,
  )
})
