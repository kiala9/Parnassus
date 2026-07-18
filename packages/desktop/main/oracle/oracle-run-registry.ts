/**
 * Side-effect-free multi-run AbortController registry for Oracle.
 * Imported/re-exported by oracle-service; safe to unit-test without electron-store.
 */

/** Active runs keyed by runId — cancel never clears a newer run's controller. */
const activeRuns = new Map<string, AbortController>()

export function registerOracleRun(runId: string, controller: AbortController): void {
  activeRuns.set(runId, controller)
}

export function unregisterOracleRun(runId: string): void {
  activeRuns.delete(runId)
}

/** Abort one run by id (identity-safe). */
export function abortOracleRun(runId: string): boolean {
  const c = activeRuns.get(runId)
  if (!c) return false
  c.abort()
  return true
}

/** Abort all active Oracle runs (oracle:cancel with no id). */
export function abortAllOracleRuns(): number {
  let n = 0
  for (const [, c] of activeRuns) {
    c.abort()
    n += 1
  }
  return n
}

export function activeOracleRunCount(): number {
  return activeRuns.size
}

export function __resetOracleRunRegistryForTests(): void {
  activeRuns.clear()
}
