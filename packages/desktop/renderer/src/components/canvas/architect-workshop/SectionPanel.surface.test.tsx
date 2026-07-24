// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { serializeHookDocument, stableContentHash } from '@muses/writing-formats'
import type {
  MarkerIssue,
  MarkerIssueStates,
} from '../../../../../shared/ipc-contract'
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
  markerIssueStates: MarkerIssueStates = Object.fromEntries(
    markerIssues.map((item) => [item.id, 'open' as const]),
  ),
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
              markerIssueStates,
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

  it('uses the same single 27px edit action as Volume Map for V2 surfaces', () => {
    const onToggleEdit = vi.fn()
    const { rerender } = render(
      <SectionPanel
        {...baseProps({
          onToggleEdit,
          customBody: <div data-testid="v2-custom-body">structured surface</div>,
        })}
      />,
    )

    const edit = screen.getByRole('button', { name: '编辑' })
    expect(edit).toBeEnabled()
    expect(edit).toHaveClass('aw-section-action', 'aw-section-edit-btn')
    expect(screen.queryByRole('button', { name: '查看' })).toBeNull()
    fireEvent.click(edit)
    expect(onToggleEdit).toHaveBeenCalledWith('storyFrame')
    expect(screen.getByTestId('v2-custom-body')).toBeInTheDocument()

    rerender(
      <SectionPanel
        {...baseProps({
          onToggleEdit,
          isEditing: true,
          editValue: 'working',
          customBody: <div data-testid="v2-custom-body">structured surface</div>,
        })}
      />,
    )
    expect(screen.getByRole('button', { name: '查看' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: '编辑' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看' }))
    expect(onToggleEdit).toHaveBeenLastCalledWith('storyFrame')
  })

  it('keeps Story Frame V2 on the compact Volume Map titlebar baseline', () => {
    const { container } = render(
      <SectionPanel
        {...baseProps({
          customBody: <div data-testid="v2-custom-body">structured surface</div>,
        })}
      />,
    )

    const header = container.querySelector('.aw-section-header')
    expect(header).toHaveClass('aw-section-header')
    expect(header).not.toHaveClass('aw-section-header-structured')
    expect(header).not.toHaveClass('aw-section-header-storyFrame')
    expect(header).toHaveTextContent('Story Frame')
    expect(header).toHaveTextContent('storyFrame · 四卡结构化看板')
    expect(container.querySelector('.aw-section-canvas')).not.toHaveClass(
      'aw-section-canvas-structured',
    )
  })

  it('keeps Codex draft on the same compact 39px titlebar baseline', () => {
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'codexEntries',
          customBody: <div data-testid="codex-custom-body">Codex surface</div>,
        })}
      />,
    )

    const header = container.querySelector('.aw-section-header')
    expect(header).toHaveClass('aw-section-header')
    expect(header).not.toHaveClass('aw-section-header-structured')
    expect(header).not.toHaveClass('aw-section-header-codexEntries')
    expect(header).toHaveTextContent('Codex 草稿')
    expect(container.querySelector('.aw-section-canvas')).not.toHaveClass(
      'aw-section-canvas-structured',
    )
  })

  it('renders pendingHooks as structured cards without exposing the GFM source', () => {
    const table = [
      '| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| H001 | 钥匙丢失 | mystery | planted | 0 | 0 | 找回钥匙 | near-term | true | 起手埋设 |',
    ].join('\n')
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'pendingHooks',
          value: table,
        })}
      />,
    )
    expect(container.querySelector('.aw-hooks-form')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(container.querySelector('table')).toBeNull()
    expect(screen.getByRole('tab', { name: '已展开 H001' })).toHaveTextContent('H001')
    expect(screen.getByText('钥匙丢失')).toBeInTheDocument()
  })

  it('keeps pendingHooks on the structured surface in edit and annotation modes', () => {
    const table = [
      '| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| H001 | 钥匙丢失 | mystery | planted | 0 | 0 | 找回钥匙 | near-term | true | |',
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
          isEditing: true,
          editValue: table,
          markerIssues: [annotIssue],
          markerIssueStates: { 'hook-1': 'open' },
        })}
      />,
    )
    expect(container.querySelector('.aw-hooks-form')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(screen.getByLabelText('H001 描述')).toBeEnabled()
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

  it('keeps unresolved pendingHooks issues in the rail without restoring a source editor', () => {
    const value = [
      '| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| H001 | 伏笔钥匙 | mystery | planted | 0 | 0 | 第三章回收 | near-term | true | |',
    ].join('\n')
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

    expect(container.querySelector('.aw-hooks-form')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(container.querySelector('.aw-cm-issue-card-slot')).toBeNull()
    expect(container.querySelector('.aw-marker-card-rail')).not.toBeNull()
  })

  it('removes closed StoryFrame issues from marks while open siblings remain visible', () => {
    const value = '## 世界设定\n\n潮汐法则维持城市运转，海眼记录每次偏航。'
    const makeIssue = (id: string, evidence: string): MarkerIssue => ({
      ...openIssue,
      id,
      evidence,
      anchor: {
        matchQuality: 'exact',
        charStart: value.indexOf(evidence),
        charEnd: value.indexOf(evidence) + evidence.length,
      },
    })
    const open = makeIssue('story-open', '潮汐法则')
    const dismissed = makeIssue('story-dismissed', '海眼记录')
    const { container } = render(productionDeck(
      'storyFrame',
      value,
      [open, dismissed],
      { 'story-open': 'open', 'story-dismissed': 'dismissed' },
    ))

    expect(container.querySelector('[data-comment-issue-id="story-open"]')).not.toBeNull()
    expect(container.querySelector('[data-comment-issue-id="story-dismissed"]')).toBeNull()
  })

  it('removes closed role issues from inline marks while open siblings remain visible', () => {
    const value = [
      '---ROLE---',
      'name: 米可',
      '---CONTENT---',
      '潮汐法则约束航路，海眼记录每次偏航。',
    ].join('\n')
    const makeIssue = (id: string, evidence: string): MarkerIssue => ({
      ...openIssue,
      id,
      section: 'roles',
      evidence,
      anchor: {
        matchQuality: 'exact',
        charStart: value.indexOf(evidence),
        charEnd: value.indexOf(evidence) + evidence.length,
      },
    })
    const open = makeIssue('role-open', '潮汐法则')
    const dismissed = makeIssue('role-dismissed', '海眼记录')
    const { container } = render(productionDeck(
      'roles',
      value,
      [open, dismissed],
      { 'role-open': 'open', 'role-dismissed': 'dismissed' },
    ))

    expect(container.querySelector('[data-comment-issue-id="role-open"]')).not.toBeNull()
    expect(container.querySelector('[data-comment-issue-id="role-dismissed"]')).toBeNull()
  })

  it('routes only open pendingHooks issues to floating semantic marks', () => {
    const value = serializeHookDocument([{
      id: 'H001',
      description: '伏笔钥匙',
      type: 'mystery',
      status: 'planted',
      startChapter: 0,
      lastAdvancedChapter: 0,
      expectedPayoff: '第三章回收',
      payoffTiming: 'near-term',
      coreHook: true,
      notes: '',
    }])
    const sourceHash = stableContentHash(value)
    const open: MarkerIssue = {
      ...openIssue,
      id: 'pending-open',
      section: 'pendingHooks',
      severity: 'warn',
      evidence: '伏笔钥匙',
      semanticTargetAvailable: true,
      semanticTarget: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'description',
      },
      semanticSourceHash: sourceHash,
    }
    const dismissed: MarkerIssue = {
      ...open,
      id: 'pending-dismissed',
      evidence: '第三章回收',
      semanticTarget: {
        section: 'pending_hooks',
        recordId: 'H001',
        field: 'expectedPayoff',
      },
    }
    const { container } = render(productionDeck(
      'pendingHooks',
      value,
      [open, dismissed],
      { 'pending-open': 'open', 'pending-dismissed': 'dismissed' },
    ))

    const openTarget = container.querySelector<HTMLElement>(
      '[data-hook-id="H001"] [data-semantic-field="description"]',
    )
    const dismissedTarget = container.querySelector<HTMLElement>(
      '[data-hook-id="H001"] [data-semantic-field="expectedPayoff"]',
    )
    expect(openTarget).toHaveClass('aw-hook-mark', 'aw-hook-mark-warn')
    expect(openTarget).toHaveAttribute('data-comment-issue-ids', 'pending-open')
    expect(dismissedTarget).not.toHaveClass('aw-hook-mark')

    const toggle = screen.getByRole('button', { name: '关闭批注模式' })
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: '打开批注模式' })).toBeInTheDocument()
    expect(container.querySelector('.aw-hooks-form')).not.toBeNull()
    expect(openTarget).not.toHaveClass('aw-hook-mark')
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

describe('SectionPanel volumeMap routing (Task 4)', () => {
  const validVolume = `---VOLUME---
id: V001
title: 潮起
---THEME---
名与遗忘。
---EMOTIONAL_ARC---
窒息 → 试探 → 第一次反抗。
---OBJECTIVE---
取得离港资格。
---KEY_RESULTS---
1. 获得剑名
2. 查清测潮碑异常
3. 建立第一批盟友
---BRIDGE_PROMISE---
下一卷进入远海。
---IRREVERSIBLE_EVENT---
主角之名被海眼记录。
---END_VOLUME---

---PACING_PRINCIPLES---
1. 前三章一个小高潮。
---END_VOLUME_MAP---`
  const legacyVolume = `## 第一卷：潮起
### 主题
名与遗忘。
### 情绪弧
压抑到反抗。
### 核心目标
取得离港资格。
### 关键结果
1. 获得剑名
2. 查清测潮碑异常
### 桥接承诺
下一卷进入远海。
### 不可逆事件
主角之名被记录。

## 节奏原则
1. 三章一转折。`
  const invalidVolume = '自由文本，没有任何卷头。'
  const volumeIssue: MarkerIssue = {
    ...openIssue,
    id: 'vol-issue-1',
    section: 'volumeMap',
    evidence: '取得离港资格',
    anchor: {
      matchQuality: 'exact',
      charStart: validVolume.indexOf('取得离港资格'),
      charEnd: validVolume.indexOf('取得离港资格') + 6,
    },
  }

  it('read mode uses structured VolumeWorkshopEditor without CM6', () => {
    const { container } = render(
      <SectionPanel {...baseProps({ field: 'volumeMap', value: validVolume })} />,
    )
    expect(container.querySelector('.aw-volume-workshop')).not.toBeNull()
    expect(container.querySelector('.aw-volume-map')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
  })

  it('annotation mode stays on structured volume workshop, not CM6', () => {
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
    expect(container.querySelector('.aw-volume-workshop')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
  })

  it('edit mode keeps structured workshop and does not expose a source editor', () => {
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
    expect(container.querySelector('.aw-volume-workshop')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(onEditChange).not.toHaveBeenCalled()
  })

  it('projects parseable legacy Markdown and canonicalizes to sentinel on edit enter', () => {
    const onEditChange = vi.fn()
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'volumeMap',
          value: legacyVolume,
          isEditing: true,
          editValue: legacyVolume,
          onEditChange,
        })}
      />,
    )
    expect(container.querySelector('.aw-volume-workshop')).not.toBeNull()
    expect(screen.getByLabelText('V001 标题')).toHaveValue('潮起')
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(onEditChange).toHaveBeenCalledTimes(1)
    const emitted = onEditChange.mock.calls[0]?.[1] as string
    expect(emitted).toContain('---VOLUME---')
    expect(emitted).toContain('---END_VOLUME_MAP---')
    expect(emitted).toContain('id: V001')
  })

  it('read-only legacy projection does not rewrite parent content', () => {
    const onEditChange = vi.fn()
    render(
      <SectionPanel
        {...baseProps({
          field: 'volumeMap',
          value: legacyVolume,
          isEditing: false,
          onEditChange,
        })}
      />,
    )
    expect(onEditChange).not.toHaveBeenCalled()
  })

  it('unparseable volume map shows incomplete state without a source editor', () => {
    const { container } = render(
      <SectionPanel {...baseProps({ field: 'volumeMap', value: invalidVolume })} />,
    )
    expect(container.querySelector('.aw-volume-format-error')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(container.textContent).toContain('卷纲格式待补全')
    expect(container.querySelector('.aw-volume-rebuild')).toBeNull()
  })

  it('edit mode exposes rebuild action for unparseable volume maps', () => {
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'volumeMap',
          value: invalidVolume,
          isEditing: true,
          editValue: invalidVolume,
        })}
      />,
    )
    expect(container.querySelector('.aw-volume-format-error')).not.toBeNull()
    expect(container.querySelector('.aw-volume-rebuild')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
  })

  it('keeps volumeMap issues rail-only without restoring a source editor', () => {
    const { container } = render(productionDeck('volumeMap', validVolume, [volumeIssue]))
    expect(container.querySelector('.aw-volume-workshop')).not.toBeNull()
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(container.querySelector('.aw-cm-issue-card-slot')).toBeNull()
    expect(container.querySelector('.aw-marker-card-rail')).not.toBeNull()
  })

  it('removes closed volume issues from semantic marks while open siblings remain visible', () => {
    const sourceHash = stableContentHash(validVolume)
    const makeIssue = (
      id: string,
      field: 'theme' | 'objective',
      evidence: string,
    ): MarkerIssue => ({
      ...volumeIssue,
      id,
      evidence,
      semanticTargetAvailable: true,
      semanticSourceHash: sourceHash,
      semanticTarget: { section: 'volume_map', volumeId: 'V001', field },
    })
    const open = makeIssue('volume-open', 'objective', '取得离港资格')
    const accepted = makeIssue('volume-accepted', 'theme', '名与遗忘')
    const { container } = render(productionDeck(
      'volumeMap',
      validVolume,
      [open, accepted],
      { 'volume-open': 'open', 'volume-accepted': 'accepted' },
    ))

    const objective = container.querySelector('[data-semantic-field="objective"]')
    const theme = container.querySelector('[data-semantic-field="theme"]')
    expect(objective).toHaveClass('aw-volume-mark')
    expect(objective).toHaveAttribute('data-comment-issue-ids', 'volume-open')
    expect(theme).not.toHaveClass('aw-volume-mark')
    expect(theme).not.toHaveAttribute('data-comment-issue-ids')
  })

  it('format-blocked volume map shows diagnostics + read-only source reference, never CM6', () => {
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'volumeMap',
          value: invalidVolume,
          isEditing: true,
          editValue: invalidVolume,
          formatSection: {
            section: 'volume_map',
            status: 'needs_input',
            diagnostics: [{ code: 'volume.theme', message: '主题缺失' }],
            sourceMap: { contentHash: 'x', entries: [] },
            operations: [],
            beforeHash: 'x',
            afterHash: 'x',
            originalSource: invalidVolume,
          },
        })}
      />,
    )
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(container.querySelector('textarea.aw-section-editor')).toBeNull()
    expect(container.textContent).toContain('卷纲格式待补全')
    expect(container.textContent).toContain('主题缺失')
    expect(container.querySelector('.aw-format-source-ref')).not.toBeNull()
    expect(container.querySelector('.aw-format-source-pre')?.textContent).toContain(invalidVolume)
  })

  it('format-blocked pendingHooks shows diagnostics + read-only source reference, never CM6', () => {
    const brokenHooks = '| not a real hook table'
    const { container } = render(
      <SectionPanel
        {...baseProps({
          field: 'pendingHooks',
          value: brokenHooks,
          isEditing: true,
          editValue: brokenHooks,
          formatSection: {
            section: 'pending_hooks',
            status: 'invalid',
            diagnostics: [{ code: 'hooks.table', message: '表头无法识别' }],
            sourceMap: { contentHash: 'h', entries: [] },
            operations: [],
            beforeHash: 'h',
            afterHash: 'h',
            originalSource: brokenHooks,
          },
        })}
      />,
    )
    expect(container.querySelector('.aw-cm-host')).toBeNull()
    expect(container.querySelector('textarea.aw-section-editor')).toBeNull()
    expect(container.textContent).toContain('伏笔格式待补全')
    expect(container.textContent).toContain('表头无法识别')
    expect(container.querySelector('.aw-format-source-ref')).not.toBeNull()
    expect(container.querySelector('.aw-hooks-form')).not.toBeNull()
  })
})
