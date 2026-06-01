import { describe, it, expect } from 'vitest'
import { reconcileEditorContent } from './reconcile-editor-content'

describe('reconcileEditorContent', () => {
  it('loads disk content on first sight (base=null) — fixes empty-on-remount', () => {
    // Remount after a prior save: base unknown, buffer still empty, disk has X.
    // Must adopt X regardless of any prior write — never leave the editor empty.
    expect(reconcileEditorContent({ base: null, local: '', incoming: 'X', lastWritten: null }))
      .toEqual({ action: 'load', nextBase: 'X' })
  })

  it('keeps the buffer when disk is unchanged from base', () => {
    expect(reconcileEditorContent({ base: 'X', local: 'X', incoming: 'X', lastWritten: null }))
      .toEqual({ action: 'keep', nextBase: 'X' })
  })

  it('keeps the buffer on the echo of our own write — fixes false external-conflict', () => {
    // We wrote XY; the watcher echoes XY back. The user may have typed more
    // since (local=XYZ): keep their buffer, advance base, NO conflict.
    expect(reconcileEditorContent({ base: 'X', local: 'XYZ', incoming: 'XY', lastWritten: 'XY' }))
      .toEqual({ action: 'keep', nextBase: 'XY' })
  })

  it('auto-loads an external change when the buffer is clean', () => {
    // No unsaved edits (local === base) and disk changed externally → adopt it.
    expect(reconcileEditorContent({ base: 'X', local: 'X', incoming: 'Z', lastWritten: null }))
      .toEqual({ action: 'load', nextBase: 'Z' })
  })

  it('reports a conflict when the buffer is dirty and disk changed independently', () => {
    expect(reconcileEditorContent({ base: 'X', local: 'XY', incoming: 'Z', lastWritten: null }))
      .toEqual({ action: 'conflict' })
  })

  it('does not treat an external edit equal to a stale lastWritten loosely — echo match is exact', () => {
    // lastWritten was 'XY' but disk now holds 'Z' (real external change) while dirty.
    expect(reconcileEditorContent({ base: 'X', local: 'XY', incoming: 'Z', lastWritten: 'XY' }))
      .toEqual({ action: 'conflict' })
  })
})
