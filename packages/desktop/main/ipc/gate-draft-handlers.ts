/**
 * gate-draft:* — best-effort persistence of the renderer's unsubmitted gate
 * drafts (Ship 2 of gate-state persistence). One small JSON per run, stored
 * inside the run's archive dir. Mirrors FsRunArchiveStore's resilience rules:
 * never throw, never create a run dir that the recorder didn't begin (orphan
 * dirs would pollute runs:list), reject unsafe runIds.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { GateDraftPayload } from '../../shared/ipc-contract.js'

function draftPath(rootDir: string, runId: string): string | null {
  if (!/^[A-Za-z0-9._-]+$/.test(runId) || runId.includes('..')) return null
  return path.join(rootDir, '.swarm', 'runs', runId, 'gate-draft.json')
}

export function readGateDraftFile(rootDir: string, runId: string): GateDraftPayload | null {
  const p = draftPath(rootDir, runId)
  if (!p || !existsSync(p)) return null
  try {
    return JSON.parse(readFileSync(p, 'utf-8')) as GateDraftPayload
  } catch {
    return null // corrupt/unreadable draft is not worth failing a render for
  }
}

export function writeGateDraftFile(
  rootDir: string,
  runId: string,
  draft: GateDraftPayload,
): boolean {
  const p = draftPath(rootDir, runId)
  if (!p || !existsSync(path.dirname(p))) return false
  try {
    writeFileSync(p, JSON.stringify(draft, null, 2), 'utf-8')
    return true
  } catch {
    return false // draft persistence is best-effort; never crash the run
  }
}

export function clearGateDraftFile(rootDir: string, runId: string): boolean {
  const p = draftPath(rootDir, runId)
  if (!p || !existsSync(p)) return false
  try {
    rmSync(p)
    return true
  } catch {
    return false
  }
}
