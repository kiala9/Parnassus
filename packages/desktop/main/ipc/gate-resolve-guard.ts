export class GateActionNotLiveError extends Error {
  constructor(reason: string) {
    super(`gate action rejected: ${reason}`)
    this.name = 'GateActionNotLiveError'
    Object.setPrototypeOf(this, GateActionNotLiveError.prototype)
  }
}

/**
 * SP-B liveness + book guard. A gate mutation is only safe when the run is the
 * live in-flight run (activeRun or a pending resolver) AND the currently open
 * book owns that run. Static takeover gates have neither activeRun nor a pending
 * resolver, so this rejects them — closing the in-flight-lock bypass.
 */
export function assertGateActionLive(args: {
  runId: string
  activeRun: { runId: string; bookId: string } | null
  pendingRunIds: ReadonlySet<string>
  currentBookId: string | undefined
  metaBookId: string | undefined
}): void {
  const isLive = args.activeRun?.runId === args.runId || args.pendingRunIds.has(args.runId)
  if (!isLive) throw new GateActionNotLiveError(`runId ${args.runId} is not the live run`)
  const runBookId = args.activeRun?.bookId ?? args.metaBookId
  if (!args.currentBookId || !runBookId || args.currentBookId !== runBookId) {
    throw new GateActionNotLiveError(`current book ${args.currentBookId} does not own run ${args.runId} (book ${runBookId})`)
  }
}

/**
 * `RunArchiveStore.readMeta` THROWS on missing/unknown runId
 * (run-archive-store.ts:56; the noop store throws). Wrap it so the guard owns
 * the rejection (GateActionNotLiveError) rather than leaking a storage
 * exception that preempts the intended reject path. Returns undefined when meta
 * is absent — the guard then fails on the missing runBookId.
 */
export function readRunMetaBookId(
  store: { readMeta(runId: string): { bookId: string } },
  runId: string,
): string | undefined {
  try {
    return store.readMeta(runId)?.bookId
  } catch {
    return undefined
  }
}
