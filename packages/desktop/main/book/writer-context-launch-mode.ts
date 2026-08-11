import {
  WriterContextLaunchModeV0Schema,
  type WriterContextLaunchModeV0,
} from '@muses/writing-contracts'

export const WRITER_CONTEXT_LAUNCH_MODE_ENV_V0 = 'MUSES_WRITER_CONTEXT_LAUNCH_MODE'

/** Host-only parser. Undefined means the backward-compatible LEGACY path;
 * every supplied value must match the closed code-owned enum exactly. */
export function resolveWriterContextLaunchModeV0(
  raw: string | undefined,
): WriterContextLaunchModeV0 {
  if (raw === undefined) return 'LEGACY'
  const parsed = WriterContextLaunchModeV0Schema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(
      `Invalid ${WRITER_CONTEXT_LAUNCH_MODE_ENV_V0}: expected LEGACY, SHADOW, or FORMAL_CANARY`,
    )
  }
  return parsed.data
}

export function resolveHostWriterContextLaunchModeV0(): WriterContextLaunchModeV0 {
  return resolveWriterContextLaunchModeV0(
    process.env[WRITER_CONTEXT_LAUNCH_MODE_ENV_V0],
  )
}
