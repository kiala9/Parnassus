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
// Pinned to undici v7, not v8: v8.6.0's CacheStorage ctor unconditionally
// does `require('node:worker_threads').markAsUncloneable` (lib/web/webidl/
// index.js:5) with no runtime-feature guard, and Electron 33.4.11's bundled
// Node doesn't have that API — `new CacheStorage()` (index.js's own
// `module.exports.caches` side effect, unconditional on every `require
// ('undici')`) throws "webidl.util.markAsUncloneable is not a function" at
// main-process boot, before any window opens. v7.25.0 guards the same call
// with `runtimeFeatures.has('markAsUncloneable')` and no-ops when absent.
//
// setGlobalDispatcher writes Symbol.for('undici.globalDispatcher.1') — the
// same legacy key the runtime's built-in fetch (itself undici-based) reads
// — so the keep-alive Agent is still picked up by pi-ai's globalThis.fetch
// calls under v7. Verified against undici@7.25.0 lib/global.js (v8 only
// adds a second '.2' symbol for direct undici@8 consumers; irrelevant here
// since pi-ai never imports undici directly).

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
