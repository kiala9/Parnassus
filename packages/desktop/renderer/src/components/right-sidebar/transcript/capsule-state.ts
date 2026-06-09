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
}): CapsuleState {
  // Active only while this stage is the live, still-running tail and not yet
  // settled. `running` flips false when the stage exits — for the continuity
  // sidecar that's synthesized from the continuity-gate landing, so a returned
  // continuity audit shows 已完成 instead of a stuck 思考.
  const active = args.live && args.isLastStage && args.running && !args.settled
  if (!active) return { kind: 'done' }
  return args.hasText
    ? { kind: 'outputting', activity: args.activity }
    : { kind: 'thinking', activity: args.activity }
}
