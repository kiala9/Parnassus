import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readResolvedFingerprints, setResolvedFingerprint } from './audit-resolved.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tmpBookRoot(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'muses-audit-resolved-'))
  roots.push(root)
  return root
}

function resolvedPath(root: string, chapter: number): string {
  return path.join(root, '.swarm', 'chapters', String(chapter).padStart(4, '0'), 'audit-resolved.json')
}

describe('audit resolved fingerprint store', () => {
  it('returns an empty set when the file is missing', () => {
    expect([...readResolvedFingerprints(tmpBookRoot(), 22)]).toEqual([])
  })

  it('returns an empty set for corrupt JSON', () => {
    const root = tmpBookRoot()
    const file = resolvedPath(root, 22)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, '{not-json', 'utf-8')

    expect([...readResolvedFingerprints(root, 22)]).toEqual([])
  })

  it('resolves and unresolves a fingerprint round trip', () => {
    const root = tmpBookRoot()

    expect([...setResolvedFingerprint(root, 22, 'fp-a', true, '2026-06-08T01:00:00.000Z')]).toEqual(['fp-a'])
    expect([...readResolvedFingerprints(root, 22)]).toEqual(['fp-a'])
    expect([...setResolvedFingerprint(root, 22, 'fp-a', false, '2026-06-08T01:01:00.000Z')]).toEqual([])
    expect([...readResolvedFingerprints(root, 22)]).toEqual([])
  })

  it('stores resolved entries by fingerprint and is idempotent on duplicate resolve', () => {
    const root = tmpBookRoot()

    setResolvedFingerprint(root, 22, 'fp-a', true, '2026-06-08T01:00:00.000Z')
    setResolvedFingerprint(root, 22, 'fp-a', true, '2026-06-08T01:01:00.000Z')

    const fileJson = JSON.parse(readFileSync(resolvedPath(root, 22), 'utf-8')) as {
      resolved: Array<{ fp: string; resolvedAt: string }>
    }
    expect(fileJson.resolved).toEqual([{ fp: 'fp-a', resolvedAt: '2026-06-08T01:00:00.000Z' }])
    expect([...readResolvedFingerprints(root, 22)]).toEqual(['fp-a'])
  })

  it('creates the per-chapter file on first write', () => {
    const root = tmpBookRoot()
    const file = resolvedPath(root, 22)

    setResolvedFingerprint(root, 22, 'fp-a', true, '2026-06-08T01:00:00.000Z')

    expect(existsSync(file)).toBe(true)
  })
})
