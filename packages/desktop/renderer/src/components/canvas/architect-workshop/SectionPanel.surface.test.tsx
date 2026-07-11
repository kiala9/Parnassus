// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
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
