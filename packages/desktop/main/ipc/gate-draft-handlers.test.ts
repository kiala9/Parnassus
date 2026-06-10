import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  readGateDraftFile,
  writeGateDraftFile,
  clearGateDraftFile,
} from './gate-draft-handlers.js'
import type { GateDraftPayload } from '../../shared/ipc-contract.js'

const draft: GateDraftPayload = {
  reviseSelection: ['iss-a'],
  reviseSelectionSig: 'iss-a:block',
  continuitySig: 'review:rv-1',
  continuitySkipReason: '剧情需要',
  continuityShowSkipInput: true,
  continuityNoteInputs: { 'i1': '主角设定' },
}

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'gate-draft-'))
  // The run dir exists once the recorder begins the run.
  mkdirSync(path.join(root, '.swarm', 'runs', 'run-1'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('gate-draft file store', () => {
  it('round-trips a draft for a begun run', () => {
    expect(writeGateDraftFile(root, 'run-1', draft)).toBe(true)
    expect(readGateDraftFile(root, 'run-1')).toEqual(draft)
  })

  it('overwrites on a second write', () => {
    writeGateDraftFile(root, 'run-1', draft)
    writeGateDraftFile(root, 'run-1', { ...draft, continuitySkipReason: '改了' })
    expect(readGateDraftFile(root, 'run-1')?.continuitySkipReason).toBe('改了')
  })

  it('returns null for a missing draft and refuses a run that never began', () => {
    expect(readGateDraftFile(root, 'run-1')).toBeNull()
    // run-2 has no run dir — must NOT create orphan dirs (runs:list scans them).
    expect(writeGateDraftFile(root, 'run-2', draft)).toBe(false)
    expect(existsSync(path.join(root, '.swarm', 'runs', 'run-2'))).toBe(false)
  })

  it('clear deletes the file and tolerates a missing one', () => {
    writeGateDraftFile(root, 'run-1', draft)
    expect(clearGateDraftFile(root, 'run-1')).toBe(true)
    expect(readGateDraftFile(root, 'run-1')).toBeNull()
    expect(clearGateDraftFile(root, 'run-1')).toBe(false) // already gone — no throw
  })

  it('rejects path-traversal runIds without touching disk', () => {
    expect(writeGateDraftFile(root, '../evil', draft)).toBe(false)
    expect(readGateDraftFile(root, '..\\evil')).toBeNull()
  })

  it('returns null on corrupt JSON instead of throwing', () => {
    writeGateDraftFile(root, 'run-1', draft)
    const p = path.join(root, '.swarm', 'runs', 'run-1', 'gate-draft.json')
    rmSync(p)
    mkdirSync(p) // a directory at the file path → read/parse fails
    expect(readGateDraftFile(root, 'run-1')).toBeNull()
  })
})
