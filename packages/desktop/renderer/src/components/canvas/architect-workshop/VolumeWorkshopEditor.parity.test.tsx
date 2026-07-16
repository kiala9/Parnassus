// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { stableContentHash } from '@muses/writing-formats'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { VolumeWorkshopEditor } from './VolumeWorkshopEditor'

const RAW = `---VOLUME---
id: V001
title: 潮起
---THEME---
名与遗忘。
---EMOTIONAL_ARC---
窒息 → 反抗。
---OBJECTIVE---
取得离港资格。
---KEY_RESULTS---
1. 获得剑名
2. 查清测潮碑异常
---BRIDGE_PROMISE---
下一卷进入远海。
---IRREVERSIBLE_EVENT---
主角之名被海眼记录。
---END_VOLUME---

---PACING_PRINCIPLES---
1. 前三章一个小高潮。
2. 卷中点改变谜团理解。
---END_VOLUME_MAP---`

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  })
})

afterEach(() => cleanup())

describe('VolumeWorkshopEditor v4 reel parity', () => {
  it('renders the read-only volume as a focus-window spine and presentational panel', () => {
    const { container } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled />,
    )

    expect(screen.getByText('卷轨 ·')).toBeInTheDocument()
    expect(screen.getByText('ACTIVE')).toBeInTheDocument()
    const volumeCard = container.querySelector<HTMLElement>('[data-volume-id="V001"]')!
    expect(volumeCard).toHaveAttribute('data-volume-kind', 'volume')
    expect(volumeCard.querySelector('.aw-volume-selector-index')).toHaveTextContent('01')
    expect(volumeCard.querySelector('.aw-volume-selector-rule')).not.toBeNull()
    expect(volumeCard.querySelector('.aw-volume-selector-title')).toHaveTextContent('潮起')
    expect(volumeCard.querySelector('.aw-volume-selector-meta')).toHaveTextContent('V001')
    expect(volumeCard.querySelector('.aw-volume-selector-meter')).not.toBeNull()
    expect(volumeCard.querySelector('.aw-volume-panel-body')).not.toBeNull()
    expect(volumeCard.querySelector('input, textarea')).toBeNull()
    expect(volumeCard.querySelector('[data-semantic-field="title"]')).toHaveTextContent('潮起')
    expect(volumeCard.querySelector('[data-semantic-field="objective"]')).toHaveTextContent('取得离港资格')
    expect(volumeCard.querySelectorAll('[data-semantic-list="keyResults"]')).toHaveLength(2)
  })

  it('keeps the final principles card in the same roving reel without a fake volume id', () => {
    const { container } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled />,
    )

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(2)
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' })

    const principles = container.querySelector<HTMLElement>('[data-volume-kind="principles"]')!
    expect(principles).not.toHaveAttribute('data-volume-id')
    expect(principles).toHaveClass('is-active')
    expect(screen.getByRole('tabpanel', { name: /节奏原则/u })).toBeInTheDocument()
    expect(principles.querySelectorAll('.aw-volume-principle-list > li')).toHaveLength(2)
    expect(principles.querySelectorAll('[data-semantic-list="pacingPrinciples"]')).toHaveLength(2)
    expect(tabs[1]).toHaveAttribute('tabindex', '0')
  })

  it('retains structured edit controls inside the active reel panels', () => {
    const { container } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled={false} />,
    )

    expect(screen.getByLabelText('V001 标题')).toHaveValue('潮起')
    fireEvent.click(screen.getByRole('tab', { name: /节奏原则/u }))
    expect(screen.getByLabelText('节奏原则 1')).toHaveValue('前三章一个小高潮。')
    expect(container.querySelector('.aw-volume-principle-edit-list')).not.toBeNull()
    expect(screen.getByRole('button', { name: '添加卷' })).toBeEnabled()
  })

  it('activates the principles card for a pacing semantic locate request', () => {
    const issue = {
      id: 'pacing-issue',
      dimension: '节奏',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '前三章一个小高潮。',
      description: '节奏需要调整',
      suggestion: '重写节奏原则',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      semanticTargetAvailable: true,
      semanticSourceHash: stableContentHash(RAW),
      semanticTarget: {
        section: 'volume_map',
        list: 'pacingPrinciples',
        index: 0,
      },
    } as MarkerIssue

    const { container } = render(
      <VolumeWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        scrollRequest={{ issueId: issue.id, nonce: 1 }}
      />,
    )

    expect(container.querySelector('[data-volume-kind="principles"]')).toHaveClass('is-active')
    expect(
      container.querySelector('[data-semantic-list="pacingPrinciples"][data-semantic-index="0"]'),
    ).toHaveClass('is-semantic-target')
  })
})
