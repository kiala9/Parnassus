import { Agent, setGlobalDispatcher, getGlobalDispatcher } from 'undici'
import type { Dispatcher } from 'undici'

// LLM hardening T1 (connection reuse, spike exit 2).
//
// pi-ai constructs a fresh OpenAI/Anthropic SDK client per call and does not
// thread a fetch/dispatcher option through (openai-responses.js:150,
// anthropic.js:604+), so per-client injection is impossible without patching
// pi-ai. Both SDKs default to globalThis.fetch, which in Node/Electron main
// routes through undici's *global dispatcher* — so a process-level keep-alive
// Agent is the one seam that gives TCP/TLS session reuse across pi-ai's
// throwaway clients.
//
// Node's default dispatcher already pools connections but its
// keepAliveTimeout is 4s; consecutive LLM calls in a chapter run are minutes
// apart, so every call pays a fresh TLS handshake (100-500ms, luga RCA #2).
// This Agent keeps idle sockets around long enough to be reused (server
// keep-alive hints still win — undici caps at the server-advertised timeout).
//
// PROCESS-WIDE EFFECT: setGlobalDispatcher replaces the dispatcher for ALL
// global-fetch calls in this process (Electron main / the node process), not
// just LLM traffic. That is the point — and it is safe here because the main
// process makes no latency-sensitive non-LLM fetch calls — but keep it in
// mind before reusing this module elsewhere.
//
// undici v8 writes both Symbol.for('undici.globalDispatcher.2') (its own)
// and the legacy '.1' key (wrapped) so the runtime's built-in fetch
// (bundled undici v6/v7, reads '.1') picks the Agent up. Verified against
// undici@8.6.0 lib/global.js.

const KEEP_ALIVE_TIMEOUT_MS = 60_000
const KEEP_ALIVE_MAX_TIMEOUT_MS = 600_000

let installed = false

/**
 * Install a keep-alive undici Agent as the process-global fetch dispatcher.
 * Idempotent: only the first call installs; later calls are no-ops.
 * Returns true when this call performed the installation.
 */
export function installLlmKeepAliveDispatcher(): boolean {
  if (installed) return false
  setGlobalDispatcher(
    new Agent({
      keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS,
      keepAliveMaxTimeout: KEEP_ALIVE_MAX_TIMEOUT_MS,
    }),
  )
  installed = true
  return true
}

/** Test seam: report the current process-global dispatcher. */
export function currentGlobalDispatcher(): Dispatcher {
  return getGlobalDispatcher()
}
