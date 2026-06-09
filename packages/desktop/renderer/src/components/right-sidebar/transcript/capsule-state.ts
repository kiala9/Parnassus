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
  hasText: boolean
  activity: CapsuleActivity
}): CapsuleState {
  // Active only while this stage is the live, streaming tail and not yet
  // settled (e.g. an auditing stage whose report has landed is done).
  const active = args.live && args.isLastStage && !args.settled
  if (!active) return { kind: 'done' }
  return args.hasText
    ? { kind: 'outputting', activity: args.activity }
    : { kind: 'thinking', activity: args.activity }
}
