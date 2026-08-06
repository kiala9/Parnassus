// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BookBibleDraftEditableContent } from '../../../shared/ipc-contract'
import type { DraftEditState } from '../components/canvas/architect-workshop/draft-edit-reducer'
import {
  useDraftAutoSave,
  type UseDraftAutoSaveOptions,
} from './use-draft-autosave'

const content: BookBibleDraftEditableContent = {
  storyFrame: 'story',
  volumeMap: 'volume',
  roles: 'roles',
  bookRules: 'rules',
  pendingHooks: 'hooks',
}

const working: DraftEditState = {
  mode: 'working',
  draftIndex: 1,
  baseRevision: 2,
  editDraft: content,
  original: { ...content, roles: 'old roles' },
  editingFields: ['roles'],
  saveSeq: 0,
  restoredFromSidecar: false,
  synopsis: {
    checkpointText: '',
    checkpointVersion: 0,
    workingText: '',
    generationOriginText: null,
    candidateSet: null,
    selectedCandidateId: 'A',
    saveStatus: 'idle',
    saveError: null,
  },
  bookBibleSaveStatus: 'idle',
  bookBibleSaveError: null,
  error: null,
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useDraftAutoSave save sequence', () => {
  function renderAutosave(options: UseDraftAutoSaveOptions) {
    return renderHook(() => {
      const [state, setState] = useState(working)
      return useDraftAutoSave('book-1', state, {
        ...options,
        onSaveSeqReserved: (saveSeq) => {
          setState((current) => current.mode === 'working'
            ? { ...current, saveSeq }
            : current)
          options.onSaveSeqReserved?.(saveSeq)
        },
      })
    })
  }

  it('cancels a queued sidecar write before an explicit lifecycle action', async () => {
    vi.useFakeTimers()
    const write = vi.fn().mockResolvedValue({ draftIndex: 1, revision: 2 })
    vi.stubGlobal('muses', { pipeline: { saveManualBookBibleEdit: write } })

    const view = renderAutosave({ paused: false, debounceMs: 10 })
    await act(async () => {
      await view.result.current.cancelPendingAndWait()
      await vi.advanceTimersByTimeAsync(30)
    })

    expect(write).not.toHaveBeenCalled()
  })

  it('waits for an already-started sidecar write before lifecycle cleanup continues', async () => {
    vi.useFakeTimers()
    let resolveWrite!: (value: { draftIndex: number; revision: number }) => void
    const write = vi.fn().mockImplementation(() => new Promise((resolve) => {
      resolveWrite = resolve
    }))
    vi.stubGlobal('muses', { pipeline: { saveManualBookBibleEdit: write } })

    const view = renderAutosave({ paused: false, debounceMs: 10 })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(write).toHaveBeenCalledTimes(1)

    let waitSettled = false
    let waitPromise!: Promise<void>
    act(() => {
      waitPromise = view.result.current.cancelPendingAndWait()
      void waitPromise.then(() => { waitSettled = true })
    })
    await act(async () => { await Promise.resolve() })
    expect(waitSettled).toBe(false)

    await act(async () => {
      resolveWrite({ draftIndex: 1, revision: 2 })
      await waitPromise
    })
    expect(waitSettled).toBe(true)
  })

  it('reserves its sequence before awaiting the sidecar write', async () => {
    vi.useFakeTimers()
    const write = vi.fn().mockResolvedValue({ draftIndex: 1, revision: 2 })
    vi.stubGlobal('muses', {
      pipeline: { saveManualBookBibleEdit: write },
    })
    const onSaveSeqReserved = vi.fn()

    renderAutosave({
      paused: false,
      debounceMs: 10,
      onSaveSeqReserved,
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })

    expect(write).toHaveBeenCalledTimes(1)
    expect(onSaveSeqReserved).toHaveBeenCalledWith(1)
  })

  it('does not schedule a duplicate write when sequence reservation rerenders the hook', async () => {
    vi.useFakeTimers()
    const write = vi.fn().mockResolvedValue({ draftIndex: 1, revision: 2 })
    vi.stubGlobal('muses', { pipeline: { saveManualBookBibleEdit: write } })

    renderAutosave({ paused: false, debounceMs: 10 })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(40)
    })

    expect(write).toHaveBeenCalledTimes(1)
  })

  it('persists the Synopsis lane in the V2 sidecar payload and cancels while paused', async () => {
    vi.useFakeTimers()
    const write = vi.fn().mockResolvedValue({ draftIndex: 1, revision: 2 })
    vi.stubGlobal('muses', { pipeline: { saveManualBookBibleEdit: write } })
    const synopsisLane = {
      checkpointVersion: 4,
      checkpointText: '已保存简介',
      workingText: 'Prompt 接受后的简介',
      generationOriginText: '生成前简介',
    }

    const view = renderAutosave({ paused: true, debounceMs: 10, synopsisLane })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30)
    })
    expect(write).not.toHaveBeenCalled()

    view.rerender()
    // The production caller unpauses by changing props; exercise the payload in
    // a fresh hook instance so the assertion stays focused on the sidecar shape.
    view.unmount()
    renderAutosave({ paused: false, debounceMs: 10, synopsisLane })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ synopsisLane }))
  })

  it('retries one transport failure with the next sequence and then settles', async () => {
    vi.useFakeTimers()
    const write = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ draftIndex: 1, revision: 2 })
    vi.stubGlobal('muses', { pipeline: { saveManualBookBibleEdit: write } })
    const onError = vi.fn()
    const onWriteOk = vi.fn()

    renderAutosave({ paused: false, debounceMs: 10, onError, onWriteOk })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })

    expect(write).toHaveBeenCalledTimes(2)
    expect(write.mock.calls.map(([input]) => input.saveSeq)).toEqual([1, 2])
    expect(onError).not.toHaveBeenCalled()
    expect(onWriteOk).toHaveBeenCalledWith(2)
  })

  it('fails closed on stale writes without retrying', async () => {
    vi.useFakeTimers()
    const write = vi.fn().mockRejectedValue(new Error('Stale write: saveSeq'))
    vi.stubGlobal('muses', { pipeline: { saveManualBookBibleEdit: write } })
    const onStale = vi.fn()

    renderAutosave({ paused: false, debounceMs: 10, onStale })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })

    expect(write).toHaveBeenCalledTimes(1)
    expect(onStale).toHaveBeenCalledTimes(1)
  })

  it('never reports success when the preload bridge is missing', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('muses', undefined)
    const onWriteOk = vi.fn()
    const onError = vi.fn()

    renderAutosave({ paused: false, debounceMs: 10, onWriteOk, onError })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })

    expect(onWriteOk).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
  })
})
