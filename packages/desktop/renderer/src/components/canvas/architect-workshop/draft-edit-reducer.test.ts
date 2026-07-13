import { describe, expect, it } from 'vitest'
import {
  draftEditReducer,
  hasDirtyFields,
  initialDraftEditState,
  type DraftEditAction,
  type DraftEditState,
} from './draft-edit-reducer'
import type { BookBibleDraftEditableContent } from '../../../../../shared/ipc-contract'

function reduce(state: DraftEditState, action: DraftEditAction): DraftEditState {
  return draftEditReducer(state, action)
}

function content(overrides: Partial<BookBibleDraftEditableContent> = {}): BookBibleDraftEditableContent {
  return {
    storyFrame: 'story original',
    volumeMap: 'volume original',
    roles: 'roles original',
    bookRules: 'rules original',
    pendingHooks: 'hooks original',
    ...overrides,
  }
}

describe('draftEditReducer AI revision application', () => {
  it('applies an accepted AI revision to viewed content as a dirty working draft', () => {
    const viewing = reduce(initialDraftEditState, {
      type: 'INIT',
      draftIndex: 1,
      activeRevision: 2,
      original: content(),
    })

    const next = reduce(viewing, {
      type: 'APPLY_AI_REVISION',
      field: 'roles',
      value: 'roles merged',
    })

    expect(next.mode).toBe('working')
    if (next.mode === 'working') {
      expect(next.draftIndex).toBe(1)
      expect(next.baseRevision).toBe(2)
      expect(next.original.roles).toBe('roles original')
      expect(next.original.storyFrame).toBe('story original')
      expect(next.editDraft.roles).toBe('roles merged')
      expect(next.editDraft.storyFrame).toBe('story original')
      expect(next.editingFields).toEqual(['roles'])
      expect(next.restoredFromSidecar).toBe(false)
      expect(hasDirtyFields(next)).toBe(true)
    }
  })

  it('applies an accepted AI revision to working draft without mutating original', () => {
    const viewing = reduce(initialDraftEditState, {
      type: 'INIT',
      draftIndex: 1,
      activeRevision: 2,
      original: content(),
    })
    const working = reduce(viewing, {
      type: 'START_EDIT',
      field: 'storyFrame',
      original: content(),
    })
    const edited = reduce(working, {
      type: 'UPDATE_FIELD',
      field: 'storyFrame',
      value: 'story edited',
    })

    const next = reduce(edited, {
      type: 'APPLY_AI_REVISION',
      field: 'roles',
      value: 'roles merged',
    })

    expect(next.mode).toBe('working')
    if (next.mode === 'working') {
      expect(next.original.roles).toBe('roles original')
      expect(next.original.storyFrame).toBe('story original')
      expect(next.editDraft.roles).toBe('roles merged')
      expect(next.editDraft.storyFrame).toBe('story edited')
      expect(next.editingFields).toEqual(['storyFrame', 'roles'])
      expect(hasDirtyFields(next)).toBe(true)
    }
  })

  it('keeps an accepted AI revision when its section editor is closed', () => {
    const viewing = reduce(initialDraftEditState, {
      type: 'INIT',
      draftIndex: 1,
      activeRevision: 2,
      original: content(),
    })
    const accepted = reduce(viewing, {
      type: 'APPLY_AI_REVISION',
      field: 'storyFrame',
      value: 'story accepted from AI',
    })

    const closed = reduce(accepted, {
      type: 'TOGGLE_FIELD',
      field: 'storyFrame',
    })

    expect(closed.mode).toBe('working')
    if (closed.mode === 'working') {
      expect(closed.editingFields).toEqual([])
      expect(closed.editDraft.storyFrame).toBe('story accepted from AI')
      expect(closed.original.storyFrame).toBe('story original')
      expect(hasDirtyFields(closed)).toBe(true)
    }
  })

  it('returns to viewing when the last clean section editor is closed', () => {
    const viewing = reduce(initialDraftEditState, {
      type: 'INIT',
      draftIndex: 1,
      activeRevision: 2,
      original: content(),
    })
    const working = reduce(viewing, {
      type: 'START_EDIT',
      field: 'storyFrame',
      original: content(),
    })

    const closed = reduce(working, {
      type: 'TOGGLE_FIELD',
      field: 'storyFrame',
    })

    expect(closed.mode).toBe('viewing')
    if (closed.mode === 'viewing') {
      expect(closed.original.storyFrame).toBe('story original')
    }
  })

  it('does not apply accepted AI revisions while saving or idle', () => {
    const viewing = reduce(initialDraftEditState, {
      type: 'INIT',
      draftIndex: 1,
      activeRevision: 2,
      original: content(),
    })
    const working = reduce(viewing, {
      type: 'START_EDIT',
      field: 'roles',
      original: content(),
    })
    const saving = reduce(working, { type: 'START_COMMIT' })

    expect(
      reduce(saving, {
        type: 'APPLY_AI_REVISION',
        field: 'roles',
        value: 'roles merged',
      }),
    ).toBe(saving)
    expect(
      reduce(initialDraftEditState, {
        type: 'APPLY_AI_REVISION',
        field: 'roles',
        value: 'roles merged',
      }),
    ).toBe(initialDraftEditState)
  })
})
