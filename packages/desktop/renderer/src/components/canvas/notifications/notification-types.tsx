import type { ReactNode } from 'react'
import type {
  CodexChangeProposal,
  ContinuityIntervalSuggestion,
  OutlinerProposal,
} from '@muses/writing-contracts'
import { IconTrending, IconGitBranch, IconImport, IconLibrary } from '../../icons.js'
import { proposalRailLabel } from '../outline-workshop/hooks/useCodexProposals.js'

// ── 契约（halo Q1 加厚版，P9-extensible）─────────────────────────────
export interface NotificationContent {
  readonly title: string
  readonly description: string
  readonly icon?: ReactNode
  readonly badges?: ReadonlyArray<{
    readonly label: string
    readonly tone: 'neutral' | 'warn' | 'danger'
  }>
  readonly detail?: ReactNode
  readonly status?: 'pending' | 'stale' | 'conflict' | 'resolving'
  readonly tone?: 'alert' | 'warn' | 'good' | 'gold' | 'info'
}

export interface NotificationAction {
  readonly id: string
  readonly label: string
  readonly variant: 'primary' | 'ghost'
  readonly opens?: 'surface'
  readonly onClick: (item: NotificationItem) => void | Promise<void>
  readonly disabled?: (item: NotificationItem) => boolean
  readonly busy?: (item: NotificationItem) => boolean
}

export interface NotificationItem<
  TKind extends string = string,
  TData = unknown,
> {
  readonly id: string
  readonly kind: TKind
  readonly createdAt: string
  readonly data: TData
}

// NC 组件注入的通用 dispatcher 包。每类型按需取自己要的。
// 新类型（P9）加新 dispatcher 时，扩展这个接口（NC 组件建 ctx 时补）。
// 这样 P9 加类型 = 加一条 handler + 往 ctx 加它的 dispatcher，
// 不动 NC 组件的渲染逻辑、不动 panel JSX = 真「零改插」。
export interface NotificationActionContext {
  readonly resolveIntervalSuggestion?: (
    suggestion: ContinuityIntervalSuggestion,
    action: 'accept' | 'dismiss',
  ) => Promise<void>
  readonly requestOpenProposal?: (proposalId: string) => void
  readonly onOpenWorkshop?: () => void
  readonly requestOpenRunReview?: (runId: string, focus?: 'revise' | 'continuity' | 'story-conflict') => void
  readonly requestOpenCodexReview?: (proposalId: string, bookId: string) => void
  readonly requestSeedImport?: () => Promise<void>
  /** Later — hide for current book-open epoch only. */
  readonly dismissSeedImport?: () => void
}

export interface NotificationTypeHandler<TData = unknown> {
  readonly kind: string
  readonly sectionLabel: string
  readonly priority?: number
  readonly describe: (data: TData) => NotificationContent
  readonly render?: (item: NotificationItem<string, TData>) => ReactNode
  readonly actions: (
    item: NotificationItem<string, TData>,
    ctx: NotificationActionContext,
  ) => ReadonlyArray<NotificationAction>
}

// ── continuity interval suggestion 类型 ──────────────────────────────
// Data shape = ContinuityIntervalSuggestion (from writing-contracts).
// Actions 走 ctx.resolveIntervalSuggestion（NC 注入 IPC resolve）。
// describe() is pure: title/desc/icon from data only.
export const continuityIntervalHandler: NotificationTypeHandler<ContinuityIntervalSuggestion> =
  {
    kind: 'continuity-interval-suggestion',
    sectionLabel: '连续性审计',
    priority: 10,
    describe: (data) => ({
      title: `本书连续 ${data.triggerPasses} 次通过连续性审计`,
      description: `可将本书审计间隔从 ${data.currentIntervalChapters} 章调至 ${data.suggestedIntervalChapters} 章，减少长上下文审计消耗。`,
      icon: <IconTrending size={14} aria-hidden="true" />,
    }),
    actions: (item, ctx) => [
      {
        id: 'accept',
        label: '允许',
        variant: 'primary',
        onClick: async () => {
          await ctx.resolveIntervalSuggestion?.(
            item.data,
            'accept',
          )
        },
      },
      {
        id: 'dismiss',
        label: '忽略',
        variant: 'ghost',
        onClick: async () => {
          await ctx.resolveIntervalSuggestion?.(
            item.data,
            'dismiss',
          )
        },
      },
    ],
  }

// ── outline proposal 类型 ─────────────────────────────────────────────
// Data shape = OutlinerProposal. Actions 走 ctx.requestOpenProposal +
// ctx.onOpenWorkshop（NC 注入：provider context + App 回调）。
export const outlineProposalHandler: NotificationTypeHandler<OutlinerProposal> = {
  kind: 'outline-proposal',
  sectionLabel: '大纲提案待审',
  priority: 20,
  describe: (data) => {
    const createCount = data.items.filter((i) => i.kind === 'create').length
    return {
      title: `${outlineModeLabel(data.mode)}建议`,
      description:
        createCount > 0 ? `新增 ${createCount} 章` : `${data.items.length} 项变更`,
      icon: <IconGitBranch size={14} aria-hidden="true" />,
      status: 'pending',
    }
  },
  actions: (item, ctx) => [
    {
      id: 'review',
      label: '审查→',
      variant: 'primary',
      opens: 'surface',
      onClick: () => {
        // Use the bare proposalId from data, NOT item.id (which may be
        // namespaced with a 'prop-' prefix by the NC component for cross-type
        // id disambiguation). requestOpenProposal → pendingOpenProposalId →
        // setActiveProposalId → doc.proposals[id] lookup needs the bare id.
        ctx.requestOpenProposal?.(item.data.id)
        ctx.onOpenWorkshop?.()
      },
    },
  ],
}

function outlineModeLabel(mode: OutlinerProposal['mode']): string {
  switch (mode) {
    case 'volume-expand':
      return '卷展开'
    case 'chapter-create':
      return '加章'
    case 'cold-start':
      return '冷启动'
    case 'single-chapter':
      return '单章'
    case 'restructure':
      return '结构重组'
    default:
      return '大纲'
  }
}

export interface CodexSeedImportData {
  readonly bookId: string
  readonly create: number
  readonly patchMissing: number
  readonly alreadyCovered?: number
  readonly candidates?: number
}

// ── codex change proposal review 类型 ─────────────────────────────────
// Data shape = CodexChangeProposal. Actions 走 ctx.requestOpenCodexReview
// （CanvasView 监听 parnassus:open-codex-proposal → 打开秘典并选中提案）.
export const codexProposalReviewHandler: NotificationTypeHandler<CodexChangeProposal> = {
  kind: 'codex-proposal-review',
  sectionLabel: '秘典提案待审',
  priority: 30,
  describe: (data) => {
    const label = proposalRailLabel(data)
    const agent = data.generatedBy?.agent
    return {
      title: label,
      description:
        data.status === 'conflict'
          ? '秘典提案冲突，需人工裁决'
          : '秘典字段变更待审',
      icon: <IconLibrary size={14} aria-hidden="true" />,
      status: data.status === 'conflict' ? 'conflict' : 'pending',
      tone: data.status === 'conflict' ? 'warn' : 'info',
      badges: agent
        ? [{ label: agent, tone: 'neutral' as const }]
        : [{ label: 'codex', tone: 'neutral' as const }],
    }
  },
  actions: (item, ctx) => [
    {
      id: 'review',
      label: '审查→',
      variant: 'primary',
      opens: 'surface',
      onClick: () => {
        // Bare proposal id + bookId from data (item.id may be namespaced).
        ctx.requestOpenCodexReview?.(item.data.id, item.data.bookId)
      },
    },
  ],
}

/** P9·SEED — 设定稿导入秘典（accept → shallow seed; Later = epoch hide）. */
export const codexSeedImportHandler: NotificationTypeHandler<CodexSeedImportData> = {
  kind: 'codex-seed-import',
  sectionLabel: '设定稿导入秘典',
  priority: 15,
  describe: (data) => {
    const wouldAdd = data.create + data.patchMissing
    return {
      title: '从设定稿导入秘典',
      description:
        wouldAdd > 0
          ? `可按当前进度导入约 ${wouldAdd} 条设定（新建 ${data.create} · 补缺 ${data.patchMissing}）`
          : '可按当前进度将设定稿导入秘典（浅导入）',
      icon: <IconImport size={14} aria-hidden="true" />,
      status: 'pending',
      tone: 'info',
      badges: [{ label: '按当前进度', tone: 'neutral' }],
    }
  },
  actions: (_item, ctx) => [
    {
      id: 'accept',
      label: '导入',
      variant: 'primary',
      onClick: async () => {
        await ctx.requestSeedImport?.()
      },
    },
    {
      id: 'later',
      label: '稍后',
      variant: 'ghost',
      onClick: () => {
        ctx.dismissSeedImport?.()
      },
    },
  ],
}

import {
  reviseGateHandler,
  continuityGateHandler,
  storyConflictHandler,
} from './gate-notification-handlers.js'

// ── 注册器 ─────────────────────────────────────────────────────────────
// P9 后续加类型 = 在这里加一条 export const xxxHandler + 注册进 map.
export const NOTIFICATION_TYPE_HANDLERS: Record<string, NotificationTypeHandler> = {
  [continuityIntervalHandler.kind]:
    continuityIntervalHandler as NotificationTypeHandler,
  [outlineProposalHandler.kind]:
    outlineProposalHandler as NotificationTypeHandler,
  [codexProposalReviewHandler.kind]:
    codexProposalReviewHandler as NotificationTypeHandler,
  [codexSeedImportHandler.kind]:
    codexSeedImportHandler as NotificationTypeHandler,
  [reviseGateHandler.kind]:
    reviseGateHandler as NotificationTypeHandler,
  [continuityGateHandler.kind]:
    continuityGateHandler as NotificationTypeHandler,
  [storyConflictHandler.kind]:
    storyConflictHandler as NotificationTypeHandler,
}

/** Higher priority first — shared by feed + Console primary + Hub is-primary. */
export function sortNotificationItemsByPriority(
  items: ReadonlyArray<NotificationItem>,
  handlers: Record<string, NotificationTypeHandler> = NOTIFICATION_TYPE_HANDLERS,
): NotificationItem[] {
  return [...items].sort((a, b) => {
    const pa = handlers[a.kind]?.priority ?? 0
    const pb = handlers[b.kind]?.priority ?? 0
    if (pb !== pa) return pb - pa
    return a.createdAt.localeCompare(b.createdAt)
  })
}
