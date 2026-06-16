// Mock OutlinerProposal fixtures for ghost-overlay development.
// These exist so Ship 2 Batch 4 can render the four ghost kinds and
// the destructive-confirm flow without the real Outliner IPC, which
// arrives in Ship 3. Production code paths read doc.proposals; this
// file is only consumed by TimelineView when import.meta.env.DEV.
import type { OutlinerProposal } from '@muses/writing-contracts'

// A stable build-time timestamp so the dev render stays deterministic
// for snapshot/inspection. The real proposal store stamps createdAt at
// produce time.
const FIXTURE_CREATED_AT = '2026-06-16T00:00:00.000Z'

export const MOCK_PROPOSALS: readonly OutlinerProposal[] = [
  {
    id: 'prop-create',
    status: 'pending',
    items: [
      {
        kind: 'create',
        patch: {
          title: 'AI 建议新章',
          synopsis: { summary: '主角发现线索' },
        },
        reason: '伏笔需要在此展开',
        destructive: false,
        canApply: true,
      },
    ],
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    createdAt: FIXTURE_CREATED_AT,
  },
  {
    id: 'prop-update',
    status: 'pending',
    items: [
      {
        kind: 'update',
        targetNodeId: 'ch3',
        oldSnapshot: { summary: '旧摘要' },
        patch: { summary: '新摘要 — AI 建议调整' },
        reason: '与前章衔接不够',
        destructive: false,
        canApply: true,
      },
    ],
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    createdAt: FIXTURE_CREATED_AT,
  },
  {
    id: 'prop-delete',
    status: 'pending',
    items: [
      {
        kind: 'delete',
        targetNodeId: 'ch5',
        patch: {},
        reason: '本章内容与第 4 章重复',
        destructive: true,
        canApply: true,
      },
    ],
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    createdAt: FIXTURE_CREATED_AT,
  },
  {
    id: 'prop-move',
    status: 'pending',
    items: [
      {
        kind: 'move',
        targetNodeId: 'ch4',
        patch: { newParentId: 'vol2', position: 0 },
        reason: '该章属于第二卷',
        destructive: false,
        canApply: true,
      },
    ],
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    createdAt: FIXTURE_CREATED_AT,
  },
]
