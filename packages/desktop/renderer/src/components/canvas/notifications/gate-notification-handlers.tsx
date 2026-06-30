import React from 'react'
import type { NotificationTypeHandler } from './notification-types.js'
import { IconAlertTriangle } from '../../icons.js'

export interface ReviseGateData {
  runId: string
  chapter: number
  blockCount: number
}

export interface ContinuityGateData {
  runId: string
  chapter: number
  pendingCount: number
}

export interface StoryConflictData {
  runId: string
  chapter: number
  warningCount: number
}

export const reviseGateHandler: NotificationTypeHandler<ReviseGateData> = {
  kind: 'revise-gate',
  sectionLabel: '审计',
  priority: 30,
  describe: (d) => ({
    title: `第${d.chapter}章 审计打回`,
    description: `${d.blockCount} 硬伤 · 已重入修订`,
    tone: 'alert',
    status: 'pending',
    icon: <IconAlertTriangle size={14} aria-hidden="true" />,
  }),
  actions: (item, ctx) => [
    {
      id: 'open',
      label: '查看审计',
      variant: 'primary',
      opens: 'surface',
      onClick: () => ctx.requestOpenRunReview?.(item.data.runId, 'revise'),
    },
    {
      id: 'dismiss',
      label: '忽略',
      variant: 'ghost',
      onClick: () => {},
    },
  ],
}

export const continuityGateHandler: NotificationTypeHandler<ContinuityGateData> = {
  kind: 'continuity-gate',
  sectionLabel: '连续性',
  priority: 35,
  describe: (d) => ({
    title: `第${d.chapter}章 连续性有待决策`,
    description: `${d.pendingCount} 项等待 · 已挂起`,
    tone: 'warn',
    status: 'pending',
    icon: <IconAlertTriangle size={14} aria-hidden="true" />,
  }),
  actions: (item, ctx) => [
    {
      id: 'open',
      label: '查看冲突',
      variant: 'primary',
      opens: 'surface',
      onClick: () => ctx.requestOpenRunReview?.(item.data.runId, 'continuity'),
    },
    {
      id: 'dismiss',
      label: '忽略',
      variant: 'ghost',
      onClick: () => {},
    },
  ],
}

export const storyConflictHandler: NotificationTypeHandler<StoryConflictData> = {
  kind: 'story-conflict',
  sectionLabel: '设定冲突',
  priority: 25,
  describe: (d) => ({
    title: `第${d.chapter}章 设定冲突有待决策`,
    description: `${d.warningCount} 个警告 · 已挂起`,
    tone: 'info',
    status: 'pending',
    icon: <IconAlertTriangle size={14} aria-hidden="true" />,
  }),
  actions: (item, ctx) => [
    {
      id: 'open',
      label: '去审稿',
      variant: 'primary',
      opens: 'surface',
      onClick: () => ctx.requestOpenRunReview?.(item.data.runId, 'story-conflict'),
    },
    {
      id: 'dismiss',
      label: '忽略',
      variant: 'ghost',
      onClick: () => {},
    },
  ],
}
