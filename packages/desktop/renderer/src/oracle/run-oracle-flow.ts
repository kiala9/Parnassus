/**
 * Shared Oracle entry path: always session-backed consent toolCall.
 * No-tab sidebar/skill creates scratch first — never browser confirm standalone.
 */
import type { OracleInput, OracleReportArtifact } from '@muses/writing-contracts'
import type { SessionRef } from '../../../shared/session'

export type OracleConsentDecision = 'pending' | 'accept' | 'decline'

export interface OracleFlowResult {
  readonly ok: boolean
  readonly consent: OracleConsentDecision
  readonly artifact?: OracleReportArtifact
  readonly reportHeadline?: string
  readonly error?: string
  readonly code?: string
  readonly toolCallId?: string
  readonly messageId?: string
  readonly runId?: string
  readonly sessionId?: string
}

export interface OracleFlowApi {
  parseSlash: (line: string) => Promise<
    | { ok: true; input: OracleInput }
    | { ok: false; error: string }
  >
  consentPreview: (input: OracleInput) => Promise<{
    track: string
    agentCount: number
    quotaWarning: string
    summary: string
  }>
  runInSession: (payload: {
    sessionId: string
    input: OracleInput
    userText: string
  }) => Promise<
    | {
        ok: true
        artifact: OracleReportArtifact
        reportHeadline: string
        toolCallId: string
        messageId: string
        runId: string
      }
    | { ok: false; error: string; code?: string; consent?: 'decline' | 'pending' }
  >
  /** Create scratch when no active session (sidebar/skill no-tab). */
  createScratch?: (title?: string) => Promise<SessionRef>
  /** Optional: open the created session tab in UI. */
  openSession?: (ref: SessionRef) => void
}

function defaultApi(): OracleFlowApi {
  const muses = window.muses
  if (!muses?.oracle) {
    throw new Error('window.muses.oracle is not available')
  }
  return {
    parseSlash: (line) => muses.oracle.parseSlash({ line }),
    consentPreview: (input) => muses.oracle.consentPreview(input),
    runInSession: (payload) => muses.oracle.runInSession(payload),
    createScratch: (title) => muses.session.createScratch(title),
  }
}

/**
 * Ensure a session id for Oracle: reuse active or create scratch.
 */
export async function ensureOracleSessionId(
  sessionId: string | null | undefined,
  api: Pick<OracleFlowApi, 'createScratch' | 'openSession'>,
): Promise<{ sessionId: string; created: boolean }> {
  if (sessionId) return { sessionId, created: false }
  if (!api.createScratch) {
    throw new Error('no session and createScratch unavailable')
  }
  const ref = await api.createScratch('Oracle')
  api.openSession?.(ref)
  return { sessionId: ref.id, created: true }
}

/**
 * Run Oracle from a slash line (Unicode /oracle /扫榜).
 * Always uses session toolCall consent path.
 */
export async function runOracleFromSlash(
  line: string,
  api: OracleFlowApi = defaultApi(),
  sessionId?: string | null,
): Promise<OracleFlowResult> {
  const parsed = await api.parseSlash(line)
  if (!parsed.ok) {
    return { ok: false, consent: 'pending', error: parsed.error, code: 'parse' }
  }
  return runOracleWithConsent(parsed.input, api, sessionId, line)
}

/**
 * Skill entry: builtin oracle.md triggers map to the same session flow.
 */
export async function runOracleFromSkill(
  trigger: string = '/oracle',
  api: OracleFlowApi = defaultApi(),
  sessionId?: string | null,
): Promise<OracleFlowResult> {
  const line = trigger.startsWith('/') ? trigger : `/${trigger}`
  // Skill shell may only carry the trigger; parse expands defaults.
  return runOracleFromSlash(line === '/扫榜' || line.startsWith('/扫榜') ? line : line.startsWith('/oracle') ? line : '/oracle', api, sessionId)
}

/**
 * Run Oracle from structured input (sidebar / skill / orchestrator shell).
 * Always session-backed — creates scratch when sessionId missing.
 */
export async function runOracleWithConsent(
  input: OracleInput,
  api: OracleFlowApi = defaultApi(),
  sessionId?: string | null,
  userText?: string,
): Promise<OracleFlowResult> {
  let sid: string
  try {
    const ensured = await ensureOracleSessionId(sessionId, api)
    sid = ensured.sessionId
  } catch (e) {
    return {
      ok: false,
      consent: 'pending',
      error: e instanceof Error ? e.message : String(e),
      code: 'no_session',
    }
  }

  const result = await api.runInSession({
    sessionId: sid,
    input,
    userText: userText ?? `/oracle ${input.query}`.trim(),
  })
  if (!result.ok) {
    if (result.consent === 'decline' || result.code === 'consent_declined') {
      return {
        ok: false,
        consent: 'decline',
        error: result.error,
        code: result.code ?? 'consent_declined',
        sessionId: sid,
      }
    }
    return {
      ok: false,
      consent: 'accept',
      error: result.error,
      sessionId: sid,
      ...(result.code !== undefined ? { code: result.code } : {}),
    }
  }
  return {
    ok: true,
    consent: 'accept',
    artifact: result.artifact,
    reportHeadline: result.reportHeadline,
    toolCallId: result.toolCallId,
    messageId: result.messageId,
    runId: result.runId,
    sessionId: sid,
  }
}
