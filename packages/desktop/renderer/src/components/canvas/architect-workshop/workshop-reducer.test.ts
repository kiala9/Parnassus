import { describe, expect, it } from 'vitest'
import {
  workshopReducer,
  initialState,
  type WorkshopState,
  type WorkshopAction,
  type EditableField,
} from './workshop-reducer'
import type { BookBibleDraftEditableContent } from '../../../../../shared/ipc-contract'

const MOCK_EDIT_DRAFT: BookBibleDraftEditableContent = {
  storyFrame: 'frame',
  volumeMap: 'map',
  roles: 'roles',
  bookRules: 'rules',
  pendingHooks: 'hooks',
}

function reduce(state: WorkshopState, action: WorkshopAction): WorkshopState {
  return workshopReducer(state, action)
}

describe('workshopReducer', () => {
  it('initial state is idle with no error', () => {
    expect(initialState).toEqual({ mode: 'idle', error: null })
  })

  describe('idle -> bootstrapping / viewing', () => {
    it('DRAFTS_LOADED with drafts -> viewing with finalIndex as activeIndex', () => {
      const s = reduce(initialState, {
        type: 'DRAFTS_LOADED',
        finalIndex: 3,
        newestIndex: 5,
      })
      expect(s.mode).toBe('viewing')
      if (s.mode === 'viewing') {
        expect(s.activeIndex).toBe(3)
        expect(s.error).toBeNull()
      }
    })

    it('DRAFTS_LOADED with drafts but no final -> viewing with newestIndex', () => {
      const s = reduce(initialState, {
        type: 'DRAFTS_LOADED',
        finalIndex: null,
        newestIndex: 2,
      })
      if (s.mode === 'viewing') {
        expect(s.activeIndex).toBe(2)
      }
    })

    it('DRAFTS_LOADED with no drafts -> bootstrapping', () => {
      const s = reduce(initialState, {
        type: 'DRAFTS_LOADED',
        finalIndex: null,
        newestIndex: null,
      })
      expect(s.mode).toBe('bootstrapping')
    })
  })

  describe('bootstrapping outcomes', () => {
    const bootstrapping: WorkshopState = { mode: 'bootstrapping' }

    it('BOOTSTRAP_OK -> viewing', () => {
      const s = reduce(bootstrapping, { type: 'BOOTSTRAP_OK', draftIndex: 1 })
      expect(s.mode).toBe('viewing')
      if (s.mode === 'viewing') {
        expect(s.activeIndex).toBe(1)
      }
    })

    it('BOOTSTRAP_FAIL -> idle-error with error message', () => {
      const s = reduce(bootstrapping, {
        type: 'BOOTSTRAP_FAIL',
        error: 'Network error',
      })
      expect(s.mode).toBe('idle-error')
      if (s.mode === 'idle-error') {
        expect(s.error).toBe('Network error')
      }
    })
  })

  describe('idle-error recovery', () => {
    const idleError: WorkshopState = { mode: 'idle-error', error: 'Failed' }

    it('RETRY_BOOTSTRAP -> bootstrapping', () => {
      const s = reduce(idleError, { type: 'RETRY_BOOTSTRAP' })
      expect(s.mode).toBe('bootstrapping')
    })
  })

  describe('viewing -> editing', () => {
    const viewing: WorkshopState = { mode: 'viewing', activeIndex: 1, error: null }

    it('START_EDIT -> editing with field in editingFields', () => {
      const s = reduce(viewing, {
        type: 'START_EDIT',
        field: 'roles',
        editDraft: MOCK_EDIT_DRAFT,
      })
      expect(s.mode).toBe('editing')
      if (s.mode === 'editing') {
        expect(s.editingFields).toEqual(['roles'])
        expect(s.editDraft).toEqual(MOCK_EDIT_DRAFT)
        expect(s.activeIndex).toBe(1)
      }
    })
  })

  describe('viewing → running via START_RUN', () => {
    const viewing: WorkshopState = { mode: 'viewing', activeIndex: 1, error: null }

    it('START_RUN(retry) → running', () => {
      const s = reduce(viewing, { type: 'START_RUN', submode: 'retry', label: 'test' })
      expect(s.mode).toBe('running')
      if (s.mode === 'running') {
        expect(s.submode).toBe('retry')
        expect(s.editDraft).toBeNull()
      }
    })

    it('START_RUN(reaudit) → running', () => {
      const s = reduce(viewing, { type: 'START_RUN', submode: 'reaudit', label: 'test' })
      expect(s.mode).toBe('running')
      if (s.mode === 'running') expect(s.submode).toBe('reaudit')
    })

    it('START_RUN(setFinal) → running', () => {
      const s = reduce(viewing, { type: 'START_RUN', submode: 'setFinal', label: 'test' })
      expect(s.mode).toBe('running')
      if (s.mode === 'running') expect(s.submode).toBe('setFinal')
    })
  })

  describe('START_RUN guard: illegal submode/source combinations', () => {
    it('viewing + START_RUN(saveEdit) → no-op', () => {
      const viewing: WorkshopState = { mode: 'viewing', activeIndex: 1, error: null }
      const s = reduce(viewing, { type: 'START_RUN', submode: 'saveEdit', label: 'test' })
      expect(s).toEqual(viewing)
    })

    it('editing + START_RUN(retry) → no-op', () => {
      const editing: WorkshopState = {
        mode: 'editing', activeIndex: 1,
        editingFields: ['roles'], editDraft: MOCK_EDIT_DRAFT,
      }
      const s = reduce(editing, { type: 'START_RUN', submode: 'retry', label: 'test' })
      expect(s).toEqual(editing)
    })

    it('editing + START_RUN(reaudit) → no-op', () => {
      const editing: WorkshopState = {
        mode: 'editing', activeIndex: 1,
        editingFields: ['roles'], editDraft: MOCK_EDIT_DRAFT,
      }
      const s = reduce(editing, { type: 'START_RUN', submode: 'reaudit', label: 'test' })
      expect(s).toEqual(editing)
    })

    it('editing + START_RUN(setFinal) → no-op', () => {
      const editing: WorkshopState = {
        mode: 'editing', activeIndex: 1,
        editingFields: ['roles'], editDraft: MOCK_EDIT_DRAFT,
      }
      const s = reduce(editing, { type: 'START_RUN', submode: 'setFinal', label: 'test' })
      expect(s).toEqual(editing)
    })
  })

  describe('editing transitions', () => {
    const editing: WorkshopState = {
      mode: 'editing',
      activeIndex: 1,
      editingFields: ['roles'],
      editDraft: MOCK_EDIT_DRAFT,
    }

    it('TOGGLE_FIELD adds a new field', () => {
      const s = reduce(editing, { type: 'TOGGLE_FIELD', field: 'volumeMap' })
      if (s.mode === 'editing') {
        expect(s.editingFields).toEqual(['roles', 'volumeMap'])
      }
    })

    it('TOGGLE_FIELD removes existing field', () => {
      const s = reduce(editing, { type: 'TOGGLE_FIELD', field: 'roles' })
      // editingFields becomes empty -> auto-transition to viewing
      expect(s.mode).toBe('viewing')
    })

    it('TOGGLE_FIELD on multi-field editing removes one, stays editing', () => {
      const multiEdit: WorkshopState = {
        ...editing,
        editingFields: ['roles', 'volumeMap'],
      }
      const s = reduce(multiEdit, { type: 'TOGGLE_FIELD', field: 'roles' })
      expect(s.mode).toBe('editing')
      if (s.mode === 'editing') {
        expect(s.editingFields).toEqual(['volumeMap'])
      }
    })

    it('CANCEL_EDIT -> viewing', () => {
      const s = reduce(editing, { type: 'CANCEL_EDIT' })
      expect(s.mode).toBe('viewing')
      if (s.mode === 'viewing') {
        expect(s.activeIndex).toBe(1)
      }
    })

    it('UPDATE_EDIT_FIELD updates editDraft value', () => {
      const s = reduce(editing, {
        type: 'UPDATE_EDIT_FIELD',
        field: 'roles',
        value: 'new roles content',
      })
      if (s.mode === 'editing') {
        expect(s.editDraft.roles).toBe('new roles content')
      }
    })

    it('START_RUN(saveEdit) -> running with editDraft carried', () => {
      const s = reduce(editing, {
        type: 'START_RUN',
        submode: 'saveEdit',
        label: '保存为新稿',
        editDraft: MOCK_EDIT_DRAFT,
      })
      expect(s.mode).toBe('running')
      if (s.mode === 'running') {
        expect(s.submode).toBe('saveEdit')
        expect(s.editDraft).toEqual(MOCK_EDIT_DRAFT)
      }
    })
  })

  describe('running transitions', () => {
    const running: WorkshopState = {
      mode: 'running',
      submode: 'retry',
      activeIndex: 1,
      label: '再次起草中',
      editDraft: null,
    }

    it('RUN_OK -> viewing', () => {
      const s = reduce(running, { type: 'RUN_OK' })
      expect(s.mode).toBe('viewing')
      if (s.mode === 'viewing') {
        expect(s.activeIndex).toBe(1)
      }
    })

    it('RUN_OK with newActiveIndex updates activeIndex', () => {
      const s = reduce(running, { type: 'RUN_OK', newActiveIndex: 3 })
      if (s.mode === 'viewing') {
        expect(s.activeIndex).toBe(3)
      }
    })

    it('RUN_FAIL -> viewing with error', () => {
      const s = reduce(running, { type: 'RUN_FAIL', error: 'Timeout' })
      if (s.mode === 'viewing') {
        expect(s.error).toBe('Timeout')
      }
    })

    it('RUN_CANCELLED -> viewing without error', () => {
      const s = reduce(running, { type: 'RUN_CANCELLED' })
      if (s.mode === 'viewing') {
        expect(s.error).toBeNull()
      }
    })
  })

  describe('SELECT_DRAFT in various states', () => {
    it('viewing: updates activeIndex', () => {
      const viewing: WorkshopState = { mode: 'viewing', activeIndex: 1, error: null }
      const s = reduce(viewing, { type: 'SELECT_DRAFT', index: 3 })
      if (s.mode === 'viewing') {
        expect(s.activeIndex).toBe(3)
      }
    })

    it('running: updates activeIndex, stays running', () => {
      const running: WorkshopState = {
        mode: 'running',
        submode: 'retry',
        activeIndex: 1,
        label: 'test',
        editDraft: null,
      }
      const s = reduce(running, { type: 'SELECT_DRAFT', index: 2 })
      expect(s.mode).toBe('running')
      if (s.mode === 'running') {
        expect(s.activeIndex).toBe(2)
      }
    })

    it('editing: updates activeIndex + exits to viewing (discard edits)', () => {
      const editing: WorkshopState = {
        mode: 'editing',
        activeIndex: 1,
        editingFields: ['roles'],
        editDraft: MOCK_EDIT_DRAFT,
      }
      const s = reduce(editing, { type: 'SELECT_DRAFT', index: 3 })
      expect(s.mode).toBe('viewing')
      if (s.mode === 'viewing') {
        expect(s.activeIndex).toBe(3)
      }
    })

    it('idle: no-op', () => {
      const s = reduce(initialState, { type: 'SELECT_DRAFT', index: 1 })
      expect(s).toEqual(initialState)
    })
  })

  describe('BC3 race: BACKEND_RUN_ENDED + late RUN_OK', () => {
    const running: WorkshopState = {
      mode: 'running', submode: 'retry', activeIndex: 1, label: 'test', editDraft: null,
    }

    it('BACKEND_RUN_ENDED → viewing, then RUN_OK with newActiveIndex updates it', () => {
      const s1 = reduce(running, { type: 'BACKEND_RUN_ENDED' })
      expect(s1.mode).toBe('viewing')
      if (s1.mode === 'viewing') expect(s1.activeIndex).toBe(1)

      const s2 = reduce(s1, { type: 'RUN_OK', newActiveIndex: 3 })
      if (s2.mode === 'viewing') expect(s2.activeIndex).toBe(3)
    })

    it('BACKEND_RUN_ENDED → viewing, then RUN_FAIL sets error', () => {
      const s1 = reduce(running, { type: 'BACKEND_RUN_ENDED' })
      const s2 = reduce(s1, { type: 'RUN_FAIL', error: 'Timeout' })
      if (s2.mode === 'viewing') expect(s2.error).toBe('Timeout')
    })

    it('RUN_OK without newActiveIndex in viewing is no-op', () => {
      const viewing: WorkshopState = { mode: 'viewing', activeIndex: 1, error: null }
      const s = reduce(viewing, { type: 'RUN_OK' })
      expect(s).toEqual(viewing)
    })

    it('BACKEND_RUN_ENDED when not running is no-op', () => {
      const viewing: WorkshopState = { mode: 'viewing', activeIndex: 1, error: null }
      expect(reduce(viewing, { type: 'BACKEND_RUN_ENDED' })).toEqual(viewing)
    })
  })

  describe('CLEAR_ERROR', () => {
    it('viewing: clears error', () => {
      const s = reduce(
        { mode: 'viewing', activeIndex: 1, error: 'old error' },
        { type: 'CLEAR_ERROR' },
      )
      if (s.mode === 'viewing') {
        expect(s.error).toBeNull()
      }
    })
  })

  describe('resuming transitions', () => {
    const viewing: WorkshopState = { mode: 'viewing', activeIndex: 1, error: null }

    it('RESUME_ARCHITECT → resuming', () => {
      const s = reduce(viewing, { type: 'RESUME_ARCHITECT', draftIndex: 3 })
      expect(s.mode).toBe('resuming')
      if (s.mode === 'resuming') expect(s.activeIndex).toBe(3)
    })

    it('RESUME_OK → viewing', () => {
      const resuming: WorkshopState = { mode: 'resuming', activeIndex: 3 }
      const s = reduce(resuming, { type: 'RESUME_OK', draftIndex: 3 })
      expect(s.mode).toBe('viewing')
      if (s.mode === 'viewing') expect(s.activeIndex).toBe(3)
    })

    it('RESUME_FAIL → viewing with error', () => {
      const resuming: WorkshopState = { mode: 'resuming', activeIndex: 3 }
      const s = reduce(resuming, { type: 'RESUME_FAIL', error: 'Network error' })
      expect(s.mode).toBe('viewing')
      if (s.mode === 'viewing') expect(s.error).toBe('Network error')
    })

    it('SELECT_DRAFT in resuming → no-op', () => {
      const resuming: WorkshopState = { mode: 'resuming', activeIndex: 3 }
      const s = reduce(resuming, { type: 'SELECT_DRAFT', index: 1 })
      expect(s).toEqual(resuming)
    })

    it('BACKEND_RUN_ENDED in resuming → no-op (RESUME_OK handles transition)', () => {
      const resuming: WorkshopState = { mode: 'resuming', activeIndex: 3 }
      const s = reduce(resuming, { type: 'BACKEND_RUN_ENDED' })
      expect(s).toEqual(resuming)
    })

    it('RESUME_FAIL with empty error → viewing without visible error', () => {
      const resuming: WorkshopState = { mode: 'resuming', activeIndex: 3 }
      const s = reduce(resuming, { type: 'RESUME_FAIL', error: '' })
      expect(s.mode).toBe('viewing')
      if (s.mode === 'viewing') expect(s.error).toBe('')
    })
  })
})
