// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import { parseVolumeMap } from './volume-map-parser'
import { VolumeMapView, type VolumeMapViewProps } from './VolumeMapView'

const RAW = [
  '## 第一卷 失声潮碑',
  '第一卷开场补充段。',
  '### 情绪曲线',
  '惊疑 → 决绝',
  '### Objective',
  '确认潮历被改写。',
  '### Key Results',
  '- KR1：潮碑显出刻痕。',
  '- KR2：组成远航队。',
  '### 卷间承诺',
  '刻痕指向旧州。',
  '### 不可逆事件',
  '永久离开原籍。',
  '',
  '## 第二卷 借名渡海',
  '### 情绪曲线',
  '昂扬 → 窒息',
  '### Objective',
  '抵达第十四州。',
  '',
  '## 第三卷 风暴摆渡',
  '### Objective',
  '穿越风暴带。',
  '',
  '## 第四卷 旧州名册',
  '### Objective',
  '找到名册真相。',
  '',
  '## 第五卷 永夜归鞘',
  '第五卷开场补充段。',
  '### Objective',
  '封闭海眼。',
  '### 不可逆事件',
  '海眼封闭。',
  '',
  '## 节奏原则',
  '每卷一次不可逆变化。',
].join('\n')

const PARSED = parseVolumeMap(RAW)

function rangeOf(raw: string, needle: string): { charStart: number; charEnd: number } {
  const first = raw.indexOf(needle)
  if (first < 0) throw new Error(`needle not found: ${needle}`)
  if (raw.indexOf(needle, first + 1) >= 0) throw new Error(`needle not unique: ${needle}`)
  return { charStart: first, charEnd: first + needle.length }
}

function makeIssue(id: string, overrides: Partial<MarkerIssue> = {}): MarkerIssue {
  return {
    id,
    dimension: '长线承载力',
    severity: 'warn',
    section: 'volumeMap',
    evidence: '',
    description: `issue ${id}`,
    suggestion: '',
    anchor: { matchQuality: 'exact' },
    ...overrides,
  }
}

function makeProps(overrides: Partial<VolumeMapViewProps> = {}): VolumeMapViewProps {
  return {
    raw: RAW,
    parsed: PARSED,
    issues: [],
    issueStates: {},
    annotationsVisible: false,
    selectedIssueId: null,
    scrollRequest: null,
    renderIssueCard: (issue) => <div data-testid={`issue-card-${issue.id}`} />,
    ...overrides,
  }
}

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
const scrollIntoViewSpy = vi.fn()

beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy
})
afterAll(() => {
  HTMLElement.prototype.scrollIntoView = originalScrollIntoView
})
beforeEach(() => {
  scrollIntoViewSpy.mockClear()
})
afterEach(() => cleanup())

function activeCard(container: HTMLElement): HTMLElement {
  const cards = container.querySelectorAll<HTMLElement>('.aw-volume-card.is-active')
  expect(cards).toHaveLength(1)
  return cards[0]!
}

describe('VolumeMapView selector structure', () => {
  it('renders one selector per parsed volume and exactly one active panel', () => {
    const { container } = render(<VolumeMapView {...makeProps()} />)
    const sequence = container.querySelector('.aw-volume-sequence')
    expect(sequence).not.toBeNull()
    expect(sequence).toHaveAttribute('role', 'tablist')

    const tabs = within(sequence as HTMLElement).getAllByRole('tab')
    expect(tabs).toHaveLength(5)
    expect(container.querySelectorAll('.aw-volume-card[data-volume-id]')).toHaveLength(5)
    expect(container.querySelectorAll('[role="tabpanel"]')).toHaveLength(1)
    expect(container.querySelectorAll('.aw-volume-card-body')).toHaveLength(1)
  })

  it('inactive cards expose ordinal/title/tone summary but no detailed body', () => {
    const { container } = render(<VolumeMapView {...makeProps()} />)
    const cards = Array.from(
      container.querySelectorAll<HTMLElement>('.aw-volume-card[data-volume-id]'),
    )
    const second = cards[1]!
    expect(second).not.toHaveClass('is-active')
    expect(second.textContent).toContain('02')
    expect(second.textContent).toContain('借名渡海')
    expect(second.textContent).toContain('昂扬 → 窒息')
    // Detailed body content stays unmounted on inactive cards.
    expect(second.textContent).not.toContain('抵达第十四州。')
    expect(second.querySelector('.aw-volume-card-body')).toBeNull()

    const fifth = cards[4]!
    expect(fifth.textContent).toContain('永夜归鞘')
    expect(fifth.textContent).not.toContain('封闭海眼。')
  })

  it('clicking a selector activates its card and scrolls it into horizontal view', async () => {
    const { container } = render(<VolumeMapView {...makeProps()} />)
    const sequence = container.querySelector<HTMLElement>('.aw-volume-sequence')!
    const targetCard = container.querySelectorAll<HTMLElement>('.aw-volume-card')[3]!
    let scrollLeft = 0
    Object.defineProperties(sequence, {
      scrollLeft: {
        configurable: true,
        get: () => scrollLeft,
        set: (value: number) => { scrollLeft = value },
      },
      clientWidth: { configurable: true, value: 300 },
      scrollWidth: { configurable: true, value: 800 },
    })
    vi.spyOn(sequence, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, right: 300, bottom: 160,
      width: 300, height: 160, toJSON: () => ({}),
    })
    vi.spyOn(targetCard, 'getBoundingClientRect').mockReturnValue({
      x: 400, y: 0, top: 0, left: 400, right: 500, bottom: 160,
      width: 100, height: 160, toJSON: () => ({}),
    })

    await userEvent.click(screen.getByRole('tab', { name: /旧州名册/ }))

    const active = activeCard(container)
    expect(active.dataset.volumeId).toBe(PARSED.volumes[3]!.id)
    expect(within(active).getByRole('tabpanel').textContent).toContain('找到名册真相。')
    expect(scrollIntoViewSpy).not.toHaveBeenCalled()
    expect(scrollLeft).toBe(300)
  })

  it('ArrowRight/ArrowLeft move selection without wrapping at first/last', async () => {
    const { container } = render(<VolumeMapView {...makeProps()} />)
    const tabs = screen.getAllByRole('tab')

    tabs[0]!.focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(activeCard(container).dataset.volumeId).toBe(PARSED.volumes[0]!.id)
    expect(tabs[0]).toHaveFocus()

    await userEvent.keyboard('{ArrowRight}')
    expect(activeCard(container).dataset.volumeId).toBe(PARSED.volumes[1]!.id)
    expect(screen.getAllByRole('tab')[1]).toHaveFocus()

    await userEvent.click(screen.getByRole('tab', { name: /永夜归鞘/ }))
    screen.getAllByRole('tab')[4]!.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(activeCard(container).dataset.volumeId).toBe(PARSED.volumes[4]!.id)
    expect(screen.getAllByRole('tab')[4]).toHaveFocus()
  })
})

describe('VolumeMapView active body content', () => {
  it('shows objective, key results, promises, irreversible event, and remainder blocks', () => {
    const { container } = render(<VolumeMapView {...makeProps()} />)
    const body = within(activeCard(container)).getByRole('tabpanel')

    expect(body.textContent).toContain('确认潮历被改写。')
    expect(body.textContent).toContain('潮碑显出刻痕。')
    expect(body.textContent).toContain('组成远航队。')
    expect(body.textContent).toContain('刻痕指向旧州。')
    expect(body.textContent).toContain('永久离开原籍。')
    expect(body.textContent).toContain('第一卷开场补充段。')

    // Every rendered block carries its source range.
    for (const block of Array.from(body.querySelectorAll<HTMLElement>('.aw-volume-block'))) {
      const from = Number(block.dataset.sourceFrom)
      const to = Number(block.dataset.sourceTo)
      expect(Number.isFinite(from)).toBe(true)
      expect(Number.isFinite(to)).toBe(true)
      expect(to).toBeGreaterThan(from)
    }
  })

  it('omits fields a volume does not have', async () => {
    const { container } = render(<VolumeMapView {...makeProps()} />)
    await userEvent.click(screen.getByRole('tab', { name: /借名渡海/ }))
    const body = within(activeCard(container)).getByRole('tabpanel')

    expect(body.textContent).toContain('抵达第十四州。')
    expect(body.textContent).not.toContain('卷间承诺')
    expect(body.textContent).not.toContain('不可逆事件')
    expect(body.textContent).not.toContain('Key Results')
  })

  it('renders pacing as a separate sibling after the sequence', () => {
    const { container } = render(<VolumeMapView {...makeProps()} />)
    const root = container.querySelector('.aw-volume-map')!
    const pacing = root.querySelector('.aw-volume-pacing')
    expect(pacing).not.toBeNull()
    expect(pacing?.textContent).toContain('每卷一次不可逆变化。')
    expect(pacing?.closest('.aw-volume-sequence')).toBeNull()

    const children = Array.from(root.children)
    const sequenceIndex = children.findIndex((child) =>
      child.classList.contains('aw-volume-sequence'),
    )
    const pacingIndex = children.findIndex((child) =>
      child.classList.contains('aw-volume-pacing'),
    )
    expect(sequenceIndex).toBeGreaterThanOrEqual(0)
    expect(pacingIndex).toBeGreaterThan(sequenceIndex)
  })
})

describe('VolumeMapView issue placement', () => {
  it('a scrollRequest activates the owning volume, highlights only the mapped slice, and mounts the card', () => {
    const issue = makeIssue('i5', {
      anchor: { ...rangeOf(RAW, '封闭海眼。'), matchQuality: 'exact' },
    })
    const { container } = render(
      <VolumeMapView
        {...makeProps({
          issues: [issue],
          issueStates: { i5: 'open' },
          annotationsVisible: true,
          selectedIssueId: 'i5',
          scrollRequest: { issueId: 'i5', nonce: 1 },
        })}
      />,
    )

    const active = activeCard(container)
    expect(active.dataset.volumeId).toBe(PARSED.volumes[4]!.id)

    const selected = container.querySelectorAll<HTMLElement>('.aw-volume-block.is-selected')
    expect(selected).toHaveLength(1)
    expect(selected[0]!.textContent).toContain('封闭海眼。')

    const slot = container.querySelector<HTMLElement>('.aw-volume-issue-slot[data-issue-id="i5"]')
    expect(slot).not.toBeNull()
    expect(slot?.previousElementSibling).toBe(selected[0])
    expect(screen.getByTestId('issue-card-i5')).toBeInTheDocument()
  })

  it('a volume-only location lands after the deterministic nearest preserved block', async () => {
    const issue = makeIssue('i-header', {
      anchor: { ...rangeOf(RAW, '## 第五卷 永夜归鞘'), matchQuality: 'exact' },
    })
    const { container } = render(
      <VolumeMapView
        {...makeProps({
          issues: [issue],
          issueStates: { 'i-header': 'open' },
          annotationsVisible: true,
        })}
      />,
    )
    await userEvent.click(screen.getByRole('tab', { name: /永夜归鞘/ }))

    const slot = container.querySelector<HTMLElement>(
      '.aw-volume-issue-slot[data-issue-id="i-header"]',
    )
    expect(slot).not.toBeNull()
    // Nearest preserved block to the header anchor is the volume's first
    // remainder block.
    const anchorBlock = slot?.previousElementSibling as HTMLElement
    expect(anchorBlock.classList.contains('aw-volume-block')).toBe(true)
    expect(anchorBlock.textContent).toContain('第五卷开场补充段。')
    expect(container.querySelectorAll('.aw-volume-block.is-selected')).toHaveLength(0)
  })

  it('an unresolved issue renders no highlight and no inline card', () => {
    const issue = makeIssue('i-none', {
      evidence: '每卷',
      anchor: { matchQuality: 'none' },
    })
    const { container } = render(
      <VolumeMapView
        {...makeProps({
          issues: [issue],
          issueStates: { 'i-none': 'open' },
          annotationsVisible: true,
          selectedIssueId: 'i-none',
          scrollRequest: { issueId: 'i-none', nonce: 7 },
        })}
      />,
    )
    expect(container.querySelectorAll('.aw-volume-issue-slot')).toHaveLength(0)
    expect(container.querySelectorAll('.aw-volume-block.is-selected')).toHaveLength(0)
    // Unresolvable scrollRequest keeps the default selection.
    expect(activeCard(container).dataset.volumeId).toBe(PARSED.volumes[0]!.id)
  })

  it('annotationsVisible=false locates nothing, highlights nothing, mounts nothing', () => {
    const issue = makeIssue('i5', {
      anchor: { ...rangeOf(RAW, '封闭海眼。'), matchQuality: 'exact' },
    })
    const { container } = render(
      <VolumeMapView
        {...makeProps({
          issues: [issue],
          issueStates: { i5: 'open' },
          annotationsVisible: false,
          selectedIssueId: 'i5',
          scrollRequest: { issueId: 'i5', nonce: 3 },
        })}
      />,
    )
    expect(container.querySelectorAll('.aw-volume-issue-slot')).toHaveLength(0)
    expect(container.querySelectorAll('.aw-volume-block.is-selected')).toHaveLength(0)
    expect(activeCard(container).dataset.volumeId).toBe(PARSED.volumes[0]!.id)
  })

  it('dismissed issues do not mount inline cards', () => {
    const issue = makeIssue('i5', {
      anchor: { ...rangeOf(RAW, '封闭海眼。'), matchQuality: 'exact' },
    })
    const { container } = render(
      <VolumeMapView
        {...makeProps({
          issues: [issue],
          issueStates: { i5: 'dismissed' },
          annotationsVisible: true,
        })}
      />,
    )
    expect(container.querySelectorAll('.aw-volume-issue-slot')).toHaveLength(0)
  })
})

describe('VolumeMapView review regressions (0592801a findings)', () => {
  it('an exact theme/tone issue selects its rendered block and mounts the sibling card', async () => {
    const issue = makeIssue('i-tone', {
      anchor: { ...rangeOf(RAW, '昂扬 → 窒息'), matchQuality: 'exact' },
    })
    const { container } = render(
      <VolumeMapView
        {...makeProps({
          issues: [issue],
          issueStates: { 'i-tone': 'open' },
          annotationsVisible: true,
          selectedIssueId: 'i-tone',
        })}
      />,
    )
    await userEvent.click(screen.getByRole('tab', { name: /借名渡海/ }))

    const selected = container.querySelectorAll<HTMLElement>('.aw-volume-block.is-selected')
    expect(selected).toHaveLength(1)
    expect(selected[0]!.textContent).toContain('昂扬 → 窒息')

    const slot = container.querySelector<HTMLElement>(
      '.aw-volume-issue-slot[data-issue-id="i-tone"]',
    )
    expect(slot).not.toBeNull()
    expect(slot?.previousElementSibling).toBe(selected[0])
    expect(screen.getByTestId('issue-card-i-tone')).toBeInTheDocument()
  })

  it('resets active card and roving tab stop when an edit invalidates every volume id', async () => {
    const { container, rerender } = render(<VolumeMapView {...makeProps()} />)
    await userEvent.click(screen.getByRole('tab', { name: /借名渡海/ }))
    expect(activeCard(container).dataset.volumeId).toBe(PARSED.volumes[1]!.id)

    const shifted = `前言改动行。\n\n${RAW}`
    const shiftedParsed = parseVolumeMap(shifted)
    rerender(<VolumeMapView {...makeProps({ raw: shifted, parsed: shiftedParsed })} />)

    expect(activeCard(container).dataset.volumeId).toBe(shiftedParsed.volumes[0]!.id)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toHaveLength(1)
    expect(tabs[0]!.tabIndex).toBe(0)
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
  })

  it('keeps exactly one reachable tab stop after the volume count shrinks', async () => {
    const { rerender } = render(<VolumeMapView {...makeProps()} />)
    await userEvent.click(screen.getByRole('tab', { name: /永夜归鞘/ }))

    const twoRaw = [
      '## 第一卷 甲',
      '### Objective',
      '目标甲。',
      '',
      '## 第二卷 乙',
      '### Objective',
      '目标乙。',
    ].join('\n')
    const twoParsed = parseVolumeMap(twoRaw)
    rerender(<VolumeMapView {...makeProps({ raw: twoRaw, parsed: twoParsed })} />)

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(2)
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toHaveLength(1)
  })

  it('a scrollRequest activation moves the roving tab stop to the owning volume', () => {
    const issue = makeIssue('i5', {
      anchor: { ...rangeOf(RAW, '封闭海眼。'), matchQuality: 'exact' },
    })
    render(
      <VolumeMapView
        {...makeProps({
          issues: [issue],
          issueStates: { i5: 'open' },
          annotationsVisible: true,
          scrollRequest: { issueId: 'i5', nonce: 1 },
        })}
      />,
    )
    const tabs = screen.getAllByRole('tab')
    expect(tabs[4]!.tabIndex).toBe(0)
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toHaveLength(1)
  })

  it('an invalid numeric anchor on a volume-only location lands after the last preserved block', async () => {
    const issue = makeIssue('i-neg', {
      evidence: '## 第五卷 永夜归鞘',
      anchor: { matchQuality: 'fuzzy', charStart: -5, charEnd: -1 },
    })
    const { container } = render(
      <VolumeMapView
        {...makeProps({
          issues: [issue],
          issueStates: { 'i-neg': 'open' },
          annotationsVisible: true,
        })}
      />,
    )
    await userEvent.click(screen.getByRole('tab', { name: /永夜归鞘/ }))

    const slot = container.querySelector<HTMLElement>(
      '.aw-volume-issue-slot[data-issue-id="i-neg"]',
    )
    expect(slot).not.toBeNull()
    const anchorBlock = slot?.previousElementSibling as HTMLElement
    expect(anchorBlock.classList.contains('aw-volume-block')).toBe(true)
    // Last preserved block of the volume, not the first/nearest-to-garbage.
    expect(anchorBlock.textContent).toContain('海眼封闭。')
  })
})

describe('VolumeMapView fallback', () => {
  it('returns null for parsed:false input instead of a blank selector', () => {
    const raw = '没有卷头的自由文本。'
    const { container } = render(
      <VolumeMapView {...makeProps({ raw, parsed: parseVolumeMap(raw) })} />,
    )
    expect(container.firstChild).toBeNull()
  })
})

describe('VolumeMapView rewrite slot placement', () => {
  it('appends a slice rewrite after the owning .aw-volume-block, never under ReactMarkdown', () => {
    const needle = '确认潮历被改写。'
    const range = rangeOf(RAW, needle)
    const volume = PARSED.volumes[0]!
    const objective = volume.objective
    expect(objective).not.toBeNull()
    const rewriteTarget = {
      slot: {
        issueId: 'vol-rw',
        sessionId: 'session-vol',
        streamId: 'session-vol',
        section: 'volumeMap' as const,
        phase: 'streaming' as const,
        terminalStatus: null,
        changes: [{
          id: 'change-1',
          from: range.charStart,
          to: range.charEnd,
          oldText: needle,
          newText: '改写后的目标',
        }],
        charCount: '改写后的目标'.length,
        candidate: '改写后的目标',
        view: 'new' as const,
        anchor: {
          matchQuality: 'exact' as const,
          charStart: range.charStart,
          charEnd: range.charEnd,
        },
        originalText: needle,
        anchorResolved: true as const,
      },
      onToggleView: vi.fn(),
      onAccept: vi.fn(),
      onRestore: vi.fn(),
      onStop: vi.fn(),
      onRetry: vi.fn(),
    }
    const { container } = render(
      <VolumeMapView
        {...makeProps({
          rewriteTarget,
          rewriteLocation: {
            volumeId: volume.id,
            volumeOrdinal: volume.ordinal,
            sliceKind: 'objective',
            sliceIndex: 0,
            from: objective!.from,
            to: objective!.to,
          },
        })}
      />,
    )
    const slots = container.querySelectorAll('.aw-rewrite-slot')
    expect(slots).toHaveLength(1)
    const slot = slots[0]!
    const group = slot.closest('.aw-volume-block-group')
    expect(group).not.toBeNull()
    const block = group!.querySelector('.aw-volume-block')
    expect(block).not.toBeNull()
    expect(block!.querySelector('.aw-rewrite-slot')).toBeNull()
    expect(block!.querySelector('.rx-host')).toBeNull()
    expect(slot.querySelector('.rx-host, .rx-toolbar')).not.toBeNull()
  })

  it('places a volume-only rewrite after .aw-volume-card-body once', () => {
    const volume = PARSED.volumes[0]!
    const originalText = RAW.slice(volume.source.from, volume.source.from + 4)
    const rewriteTarget = {
      slot: {
        issueId: 'vol-only',
        sessionId: 'session-vol-only',
        streamId: 'session-vol-only',
        section: 'volumeMap' as const,
        phase: 'done' as const,
        terminalStatus: 'complete' as const,
        changes: [{
          id: 'change-1',
          from: volume.source.from,
          to: volume.source.from + 4,
          oldText: originalText,
          newText: '卷级改写',
        }],
        charCount: '卷级改写'.length,
        candidate: '卷级改写',
        view: 'new' as const,
        anchor: {
          matchQuality: 'exact' as const,
          charStart: volume.source.from,
          charEnd: volume.source.from + 4,
        },
        originalText,
        anchorResolved: true as const,
      },
      onToggleView: vi.fn(),
      onAccept: vi.fn(),
      onRestore: vi.fn(),
      onStop: vi.fn(),
      onRetry: vi.fn(),
    }
    const { container } = render(
      <VolumeMapView
        {...makeProps({
          rewriteTarget,
          rewriteLocation: {
            volumeId: volume.id,
            volumeOrdinal: volume.ordinal,
            sliceKind: null,
            sliceIndex: null,
            from: volume.source.from,
            to: volume.source.to,
          },
        })}
      />,
    )
    const active = activeCard(container)
    const body = active.querySelector('.aw-volume-card-body')
    expect(body).not.toBeNull()
    const slots = active.querySelectorAll('.aw-rewrite-slot')
    expect(slots).toHaveLength(1)
    expect(body!.contains(slots[0]!)).toBe(false)
    expect(
      body!.compareDocumentPosition(slots[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})
