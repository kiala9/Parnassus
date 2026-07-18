/**
 * Shared consent gates for orchestrator toolCalls and Oracle session runs.
 * chat:resolve-tool-call resolves against this map only.
 * Unknown/stale toolCallId resolution fails (returns false).
 */
export type ToolCallConsentDecision =
  | { decision: 'approve'; editedArgs?: unknown }
  | { decision: 'decline' }

type GateResolver = (d: ToolCallConsentDecision) => void

const gates = new Map<string, GateResolver>()

/**
 * Register gate BEFORE broadcasting proposal so synchronous approve cannot miss.
 */
export function registerToolCallGate(
  toolCallId: string,
  resolve: GateResolver,
): void {
  gates.set(toolCallId, resolve)
}

/**
 * Register + return awaitable decision. Callers MUST await the result
 * (do not read `.decision` on the Promise object) — #98735 regression.
 */
export function waitForToolCallConsent(
  toolCallId: string,
): Promise<ToolCallConsentDecision> {
  return new Promise<ToolCallConsentDecision>((resolve) => {
    registerToolCallGate(toolCallId, resolve)
  })
}

/**
 * Resolve a pending gate. Returns false for unknown/stale ids (must fail).
 */
export function resolveToolCallGate(
  toolCallId: string,
  decision: ToolCallConsentDecision,
): boolean {
  const resolver = gates.get(toolCallId)
  if (!resolver) return false
  gates.delete(toolCallId)
  resolver(decision)
  return true
}

export function clearToolCallGate(toolCallId: string): void {
  gates.delete(toolCallId)
}

export function hasToolCallGate(toolCallId: string): boolean {
  return gates.has(toolCallId)
}

export function __resetToolCallGatesForTests(): void {
  gates.clear()
}
