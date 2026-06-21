// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { useState } from 'react'
import { describe, expect, it, afterEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { RunTabsProvider, useRunTabsContext } from './use-run-tabs.js'
import { useLiveRunAutoOpen } from './use-live-run-auto-open.js'
import type { RunState } from './use-begin-chapter.js'

type LiveRunInput = Pick<RunState, 'runId' | 'chapter' | 'status'>

function useHarness(initial: LiveRunInput) {
  const [current, setCurrent] = useState(initial)
  useLiveRunAutoOpen(current, 'book-1')
  const tabs = useRunTabsContext()
  return { ...tabs, setCurrent }
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <RunTabsProvider>{children}</RunTabsProvider>
)

describe('useLiveRunAutoOpen', () => {
  afterEach(() => {
    delete (window as unknown as { muses?: unknown }).muses
  })

  it('opens staged runs as history tabs, not transient live tabs', async () => {
    const { result } = renderHook(
      () => useHarness({ runId: 'staged-run-22', chapter: 22, status: 'staged' }),
      { wrapper },
    )

    await waitFor(() => expect(result.current.runTabs).toHaveLength(1))
    expect(result.current.runTabs[0]).toMatchObject({
      runId: 'staged-run-22',
      bookId: 'book-1',
      chapter: 22,
      status: 'staged',
    })
  })
})
