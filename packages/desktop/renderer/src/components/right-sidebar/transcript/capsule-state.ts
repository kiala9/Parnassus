/**
 * Streaming-activity state for a transcript stage capsule (the "思考 · N tok"
 * chip). Drives the visual feedback: thinking-in-progress (orange pulse),
 * output streaming (orange/grey "·输出中…"), and completion ("·已完成").
 *
 * Pure mapping — the time-based online/idle signal is fed in by the caller
 * (useStreamingActivity); "settled" marks a terminal stage (audit attached /
 * stage no longer the live tail).
 */
export type CapsuleActivity = 'online' | 'idle'

export type CapsuleState =
  | { kind: 'thinking'; activity: CapsuleActivity }
  | { kind: 'outputting'; activity: CapsuleActivity }
  | { kind: 'done' }

export function capsuleState(args: {
  live: boolean
  isLastStage: boolean
  settled: boolean
  running: boolean
  hasText: boolean
  activity: CapsuleActivity
  /**
   * True for a stage whose completion is signalled by its OWN settle event (the
   * common auditor, settled when its audit report lands) rather than by a later
   * stage starting. Such a stage runs CONCURRENTLY with the continuity sidecar,
   * which always becomes the visual tail — so losing the tail must NOT mark it
   * done. Default false: sequential stages still use "a later stage started"
   * (isLastStage === false) as their done-proxy.
   */
  awaitsSettle?: boolean
}): CapsuleState {
  // Active only while this stage is the live, still-running tail and not yet
  // settled. `running` flips false when the stage exits — for the continuity
  // sidecar that's synthesized from the continuity-gate landing, so a returned
  // continuity audit shows 已完成 instead of a stuck 思考. A self-settling stage
  // (awaitsSettle) drops the tail requirement: it stays active until its report
  // lands even after the concurrent sidecar took the tail below it.
  const tail = args.isLastStage || args.awaitsSettle === true
  const active = args.live && tail && args.running && !args.settled
  if (!active) return { kind: 'done' }
  return args.hasText
    ? { kind: 'outputting', activity: args.activity }
    : { kind: 'thinking', activity: args.activity }
}
