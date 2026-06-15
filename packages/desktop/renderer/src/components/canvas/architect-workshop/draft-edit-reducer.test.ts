import { describe, expect, it } from 'vitest'
import {
  draftEditReducer,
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
  it('applies an accepted AI revision to viewed original content', () => {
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

    expect(next.mode).toBe('viewing')
    if (next.mode === 'viewing') {
      expect(next.original.roles).toBe('roles merged')
      expect(next.original.storyFrame).toBe('story original')
    }
  })

  it('applies an accepted AI revision to both working draft and original content', () => {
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
      expect(next.original.roles).toBe('roles merged')
      expect(next.editDraft.roles).toBe('roles merged')
      expect(next.editDraft.storyFrame).toBe('story edited')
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
