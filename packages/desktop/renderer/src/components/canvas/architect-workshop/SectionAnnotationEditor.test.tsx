// @vitest-environment jsdom

import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SectionRevisionChange } from '../../../../../shared/ipc-contract'
import {
  SectionAnnotationEditor,
  WorkshopRewriteSurface,
} from './SectionAnnotationEditor'
import type { SectionRewriteTarget } from './useSectionRewrite'

vi.mock('../../right-sidebar/RedactionToolbar', () => ({
  RedactionToolbar: vi.fn(() => <div data-testid="shared-redaction-toolbar" />),
}))

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView

beforeEach(() => {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
  HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  HTMLElement.prototype.scrollIntoView = originalScrollIntoView
  vi.restoreAllMocks()
})

const BASE =
  'Alpha rule stays. Beta clause goes. Insert marker here. Omega remains.'

function change(
  id: string,
  from: number,
  to: number,
  oldText: string,
  newText: string,
): SectionRevisionChange {
  return { id, from, to, oldText, newText }
}

function makeTarget(
  changes: readonly SectionRevisionChange[],
  phase: SectionRewriteTarget['slot']['phase'] = 'done',
): SectionRewriteTarget {
  const sessionId = 'sess-d2r-1'
  return {
    slot: {
      issueId: 'issue-1',
      sessionId,
      streamId: sessionId,
      section: 'storyFrame',
      phase,
      terminalStatus: phase === 'done' ? 'complete' : null,
      changes,
      view: 'new',
      charCount: changes.reduce(
        (sum, item) => sum + Math.max(item.oldText.length, item.newText.length),
        0,
      ),
      candidate: changes.map((item) => item.newText).join(''),
      originalText: changes.map((item) => item.oldText).join(''),
      anchor: {
        matchQuality: 'exact',
        line: 1,
        charStart: changes[0]?.from ?? 0,
        charEnd: changes[0]?.to ?? 0,
      },
      anchorResolved: true,
    },
    onToggleView: vi.fn(),
    onAccept: vi.fn(),
    onRestore: vi.fn(),
    onStop: vi.fn(),
    onRetry: vi.fn(),
  }
}

describe('SectionAnnotationEditor D2R projection', () => {
  it('projects ordered insert/delete/replace covers with exactly one toolbar', async () => {
    const betaFrom = BASE.indexOf('Beta clause goes.')
    const betaTo = betaFrom + 'Beta clause goes.'.length
    const insertAt = BASE.indexOf('Insert marker here.')
    const omegaFrom = BASE.indexOf('Omega')
    const omegaTo = omegaFrom + 'Omega'.length

    // Baseline-localised display model (evolving scratch re-diffed once),
    // ordered by document position: replace, insert, delete.
    const target = makeTarget([
      change('change-1', betaFrom, betaTo, 'Beta clause goes.', 'Beta clause stays.'),
      change('change-2', insertAt, insertAt, '', 'NEW '),
      change('change-3', omegaFrom, omegaTo, 'Omega', ''),
    ])

    const { container } = render(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        rewriteTarget={target}
        renderIssueCard={() => null}
      />,
    )

    await waitFor(() => {
      expect(container.querySelectorAll('.aw-cm-rewrite-cover')).toHaveLength(3)
    })
    expect(container.querySelectorAll('.aw-cm-rewrite-toolbar-slot')).toHaveLength(1)
    expect(container.querySelector('.aw-rewrite-fallback')).toBeNull()
    expect(container.querySelector('.aw-rewrite-fallback-candidate')).toBeNull()

    const coverIds = Array.from(
      container.querySelectorAll<HTMLElement>('.aw-cm-rewrite-cover'),
    ).map((el) => el.dataset.changeId)
    expect(coverIds.sort()).toEqual(['change-1', 'change-2', 'change-3'])
  })

  it('mounts no rewrite widgets when the session has no effective edits', async () => {
    const target = makeTarget([])
    const { container } = render(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        rewriteTarget={target}
        renderIssueCard={() => null}
      />,
    )

    await waitFor(() => {
      expect(container.querySelector('.aw-cm-rewrite-cover')).toBeNull()
      expect(container.querySelector('.aw-cm-rewrite-toolbar-slot')).toBeNull()
    })
  })

  it('fails the whole projection closed when any source span no longer matches the baseline', async () => {
    const betaFrom = BASE.indexOf('Beta clause goes.')
    const target = makeTarget([
      change('insert-valid', betaFrom, betaFrom, '', 'NEW '),
      change(
        'replace-stale',
        betaFrom,
        betaFrom + 'Beta clause goes.'.length,
        'Different baseline text',
        'Beta clause stays.',
      ),
    ])

    const { container } = render(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        rewriteTarget={target}
        renderIssueCard={() => null}
      />,
    )

    await waitFor(() => {
      expect(container.querySelector('.aw-cm-rewrite-cover')).toBeNull()
      expect(container.querySelector('.aw-cm-rewrite-toolbar-slot')).toBeNull()
    })
  })

  it('WorkshopRewriteSurface is toolbar-only — no fallback candidate / aggregate cover', () => {
    const target = makeTarget([
      change('change-1', 0, 5, 'Alpha', 'ALPHA'),
    ])
    const { container } = render(
      <WorkshopRewriteSurface target={target} />,
    )

    expect(container.querySelector('.aw-rewrite-fallback')).toBeNull()
    expect(container.querySelector('.aw-rewrite-fallback-candidate')).toBeNull()
    expect(container.querySelector('.rx-host')).toBeNull()
    expect(container.querySelector('[data-testid="shared-redaction-toolbar"]')).not.toBeNull()
  })
})
