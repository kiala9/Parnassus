// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import type { EditableField } from './draft-edit-reducer'
import { SectionDeck, type SectionDeckMeta } from './SectionDeck'
import { SectionPanel } from './SectionPanel'

const openIssue: MarkerIssue = {
  id: 'issue-sf-1',
  dimension: '世界一致性',
  severity: 'warn',
  section: 'storyFrame',
  evidence: '世界',
  description: 'need annotation surface',
  suggestion: 'tweak world',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 2 },
}

afterEach(() => cleanup())

function baseProps(overrides: Partial<Parameters<typeof SectionPanel>[0]> = {}) {
  return {
    field: 'storyFrame' as const,
    value: '## 世界设定\n\n这是正文段落。',
    isActive: true,
    isEditing: false,
    editValue: null,
    onEditChange: vi.fn(),
    onToggleEdit: vi.fn(),
    collapsible: false,
    disabled: false,
    ...overrides,
  }
}

const FLOATING_META: Readonly<Record<EditableField, SectionDeckMeta>> = {
  storyFrame: { label: '世界设定', issueCount: 1 },
  volumeMap: { label: '卷纲', issueCount: 0 },
  roles: { label: '角色', issueCount: 0 },
  bookRules: { label: '规则', issueCount: 1 },
  pendingHooks: { label: '初始伏笔', issueCount: 1 },
}

function productionDeck(
  field: EditableField,
  value: string,
  markerIssues: readonly MarkerIssue[],
) {
  return (
    <SectionDeck
      viewerMeta={{
        draftIndex: 4,
        revision: 3,
        characterCount: value.length,
        status: 'audited',
        score: 76,
      }}
      activeSection={field}
      onSectionChange={vi.fn()}
      sectionMeta={FLOATING_META}
      renderSection={(candidate) =>
        candidate === field ? (
          <SectionPanel
            {...baseProps({
              field,
              value,
              markerIssues,
              markerIssueStates: Object.fromEntries(
                markerIssues.map((item) => [item.id, 'open' as const]),
              ),
            })}
          />
        ) : null
      }
    />
  )
}

describe('SectionPanel surface modes', () => {
  it('retains read-mode .aw-section-content with real Markdown nodes', () => {
    const { container } = render(<SectionPanel {...baseProps()} />)
    const content = container.querySelector('.aw-section-content')
    expect(content).not.toBeNull()
    expect(content?.querySelector('h2')).toHaveTextContent('世界设定')
    expect(content?.querySelector('p')).toHaveTextContent('这是正文段落。')
    expect(container.querySelector('.aw-cm-host')).toBeNull()
  })

  it('renders annotation mode as .aw-cm-host[data-editable="false"]', () => {
    const { container } = render(
      <SectionPanel
        {...baseProps()}
        markerIssues={[openIssue]}
        markerIssueStates={{ 'issue-sf-1': 'open' }}
      />,
    )
    const host = container.querySelector('.aw-cm-host')
    expect(host).not.toBeNull()
    expect(host).toHaveAttribute('data-editable', 'false')
  })

  it('renders edit mode as .aw-cm-host[data-editable="true"]', () => {
    const { container } = render(
      <SectionPanel
        {...baseProps({
          isEditing: true,
          editValue: '## 世界设定\n\n编辑中。',
        })}
      />,
    )
    const host = container.querySelector('.aw-cm-host')
    expect(host).not.toBeNull()
    expect(host).toHaveAttribute('data-editable', 'true')
  })

  it('keeps pendingHooks GFM table columns instead of summary cards', () => {
    const table = [
      '| 伏笔 | 埋设章 | 回收章 | 状态 | 备注A | 备注B | 备注C | 备注D | 备注E | 备注F |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| 钥匙 | 1 | 10 | 待收 | a | b | c | d | e | f |',
    ].join('\n')
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'pendingHooks',
          value: table,
        })}
      />,
    )
    const content = container.querySelector('.aw-section-content')
    expect(content).not.toBeNull()
    expect(content?.querySelector('table')).not.toBeNull()
    expect(content?.textContent).toContain('伏笔')
    expect(content?.textContent).toContain('埋设章')
    expect(content?.textContent).toContain('回收章')
    expect(content?.textContent).toContain('备注F')
    expect(container.querySelector('.aw-hook-summary-card')).toBeNull()
  })

  it('keeps annotation-mode GFM tables on the same 9px scale surface as read mode', () => {
    const table = [
      '| 伏笔 | 埋设章 | 回收章 |',
      '| --- | --- | --- |',
      '| 钥匙 | 1 | 10 |',
    ].join('\n')
    const annotIssue: MarkerIssue = {
      id: 'hook-1',
      dimension: '伏笔回收',
      severity: 'info',
      section: 'pendingHooks',
      evidence: '钥匙',
      description: 'open annotation for table surface',
      suggestion: 'keep columns',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 2 },
    }
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'pendingHooks',
          value: table,
          markerIssues: [annotIssue],
          markerIssueStates: { 'hook-1': 'open' },
        })}
      />,
    )
    const host = container.querySelector('.aw-cm-host')
    expect(host).not.toBeNull()
    expect(host).toHaveAttribute('data-editable', 'false')
    // Live-preview table widget or row chrome must exist; no summary cards.
    const hasTableChrome =
      host?.querySelector('.cm-lp-table, .cm-lp-table-row, table') !== null
    expect(hasTableChrome).toBe(true)
    expect(container.querySelector('.aw-hook-summary-card')).toBeNull()
    // Density contract is source-guarded; also assert no legacy 13px table class remains in host markup.
    expect(host?.innerHTML.includes('font-size:13px')).toBe(false)
  })

  it('keeps roles/bookRules on structured form paths when annotating', () => {
    const { container: roles } = render(
      <SectionPanel
        {...baseProps({
          field: 'roles',
          value: '---ROLE---\nname: 米可\n---CONTENT---\n观察癖',
          isEditing: true,
          editValue: '---ROLE---\nname: 米可\n---CONTENT---\n观察癖',
          markerIssues: [
            {
              ...openIssue,
              id: 'role-1',
              section: 'roles',
            },
          ],
          markerIssueStates: { 'role-1': 'open' },
        })}
      />,
    )
    expect(roles.querySelector('.aw-roles-form')).not.toBeNull()
    // Form path, not the plain markdown CM6 section surface.
    expect(roles.querySelector('.aw-section-content')).toBeNull()

    const { container: rules } = render(
      <SectionPanel
        {...baseProps({
          field: 'bookRules',
          value: '规则正文',
          isEditing: true,
          editValue: '规则正文',
          markerIssues: [
            {
              ...openIssue,
              id: 'rule-1',
              section: 'bookRules',
            },
          ],
          markerIssueStates: { 'rule-1': 'open' },
        })}
      />,
    )
    expect(rules.querySelector('.aw-bookrules-form')).not.toBeNull()
    expect(rules.querySelector('.aw-section-content')).toBeNull()
  })
})

describe('SectionPanel Phase-1 floating comment scope', () => {
  it.each([
    {
      field: 'storyFrame' as const,
      value: '## 世界设定\n\n潮汐法则维持城市运转。',
      evidence: '潮汐法则',
    },
    {
      field: 'bookRules' as const,
      value: '# 规则正文\n\n潮汐法则维持城市运转。',
      evidence: '潮汐法则',
    },
  ])('$field keeps marks but emits no inline card slot', ({ field, value, evidence }) => {
    const issue: MarkerIssue = {
      ...openIssue,
      id: `floating-${field}`,
      section: field,
      evidence,
      anchor: {
        matchQuality: 'exact',
        charStart: value.indexOf(evidence),
        charEnd: value.indexOf(evidence) + evidence.length,
      },
    }
    const { container } = render(productionDeck(field, value, [issue]))

    expect(container.querySelector('.aw-cm-host')).not.toBeNull()
    expect(container.querySelector('[data-comment-issue-id]')).not.toBeNull()
    expect(container.querySelector('.aw-cm-issue-card-slot')).toBeNull()
  })

  it('keeps an unresolved Phase-1 issue Rail-only without fabricating a mark or slot', () => {
    const issue: MarkerIssue = {
      ...openIssue,
      id: 'floating-unresolved',
      anchor: { matchQuality: 'none' },
    }
    const { container } = render(
      productionDeck('storyFrame', '## 世界设定\n\n无法定位的正文。', [issue]),
    )

    expect(container.querySelector('[data-comment-issue-id]')).toBeNull()
    expect(container.querySelector('.aw-cm-issue-card-slot')).toBeNull()
    expect(container.querySelector('.aw-marker-card-rail')).not.toBeNull()
  })

  it('retains the legacy inline-card path for a pending section', () => {
    const value = '伏笔钥匙将在第三章回收。'
    const issue: MarkerIssue = {
      ...openIssue,
      id: 'pending-inline',
      section: 'pendingHooks',
      evidence: '伏笔钥匙',
      anchor: {
        matchQuality: 'exact',
        charStart: 0,
        charEnd: 4,
      },
    }
    const { container } = render(productionDeck('pendingHooks', value, [issue]))

    expect(container.querySelector('.aw-cm-issue-card-slot')).not.toBeNull()
    expect(container.querySelector('.aw-marker-card')).not.toBeNull()
  })

  it('exposes table source geometry without inserting comment DOM into the table', () => {
    const value = [
      '| 规则 | 说明 |',
      '| --- | --- |',
      '| 潮汐法则 | 关键值 |',
    ].join('\n')
    const issue: MarkerIssue = {
      ...openIssue,
      id: 'floating-table',
      evidence: '关键值',
      anchor: {
        matchQuality: 'exact',
        charStart: value.indexOf('关键值'),
        charEnd: value.indexOf('关键值') + 3,
      },
    }
    const { container } = render(productionDeck('storyFrame', value, [issue]))

    const tableWrapper = container.querySelector(
      '.cm-lp-table-wrap[data-source-start-line][data-source-end-line]',
    )
    expect(tableWrapper).not.toBeNull()
    expect(tableWrapper?.querySelector('.aw-cm-issue-card-slot')).toBeNull()
    expect(container.querySelector('.aw-cm-issue-card-slot')).toBeNull()
  })
})

describe('SectionPanel volumeMap routing (Task 7)', () => {
  const validVolume = '## 第一卷 出发\n### Objective\n离开港口。'
  const invalidVolume = '自由文本，没有任何卷头。'
  const volumeIssue: MarkerIssue = {
    ...openIssue,
    id: 'vol-issue-1',
    section: 'volumeMap',
    evidence: '离开港口',
    anchor: {
      matchQuality: 'exact',
      charStart: validVolume.indexOf('离开港口'),
      charEnd: validVolume.indexOf('离开港口') + 4,
    },
  }

  it('read mode with a valid parse uses VolumeMapView', () => {
    const { container } = render(
      <SectionPanel {...baseProps({ field: 'volumeMap', value: validVolume })} />,
    )
    expect(container.querySelector('.aw-volume-map')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
  })

  it('annotation mode with a valid parse stays on VolumeMapView, not CM6', () => {
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'volumeMap',
          value: validVolume,
          markerIssues: [volumeIssue],
          markerIssueStates: { 'vol-issue-1': 'open' },
        })}
      />,
    )
    expect(container.querySelector('.aw-volume-map')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
  })

  it('edit mode uses CM6 with the exact raw source', () => {
    const onEditChange = vi.fn()
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'volumeMap',
          value: validVolume,
          isEditing: true,
          editValue: validVolume,
          onEditChange,
        })}
      />,
    )
    const host = container.querySelector('.aw-cm-host')
    expect(host).not.toBeNull()
    expect(host).toHaveAttribute('data-editable', 'true')
    expect(container.querySelector('.aw-volume-map')).toBeNull()
    // Entering edit must not serialize the derived card model back into raw.
    expect(onEditChange).not.toHaveBeenCalled()
  })

  it('invalid parse in read mode falls back to ReactMarkdown content', () => {
    const { container } = render(
      <SectionPanel {...baseProps({ field: 'volumeMap', value: invalidVolume })} />,
    )
    expect(container.querySelector('.aw-volume-map')).toBeNull()
    const content = container.querySelector('.aw-section-content')
    expect(content).not.toBeNull()
    expect(content?.textContent).toContain('自由文本，没有任何卷头。')
  })

  it('invalid parse in annotation mode falls back to the CM6 annotation surface', () => {
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'volumeMap',
          value: invalidVolume,
          markerIssues: [{ ...volumeIssue, anchor: { matchQuality: 'none' } }],
          markerIssueStates: { 'vol-issue-1': 'open' },
        })}
      />,
    )
    expect(container.querySelector('.aw-volume-map')).toBeNull()
    const host = container.querySelector('.aw-cm-host')
    expect(host).not.toBeNull()
    expect(host).toHaveAttribute('data-editable', 'false')
  })

  it('toggling edit and back does not rewrite the derived model', () => {
    const onEditChange = vi.fn()
    const props = baseProps({ field: 'volumeMap', value: validVolume, onEditChange })
    const { container, rerender } = render(<SectionPanel {...props} />)
    expect(container.querySelector('.aw-volume-map')).not.toBeNull()

    rerender(<SectionPanel {...props} isEditing={true} editValue={validVolume} />)
    expect(container.querySelector('.aw-cm-host')).toHaveAttribute('data-editable', 'true')

    rerender(<SectionPanel {...props} />)
    expect(container.querySelector('.aw-volume-map')).not.toBeNull()
    expect(onEditChange).not.toHaveBeenCalled()
  })
})
