/**
 * SecretFinalizationNotification model — 纯派生，无持久化未读态。
 * 三处 badge（deck tab / 秘密 filter chip / entry 行）与 Comment Rail 任务卡
 * 共用同一份派生结果；确认完成（authorApproved + 非空 revealSchedule）即自动消失。
 */
import type { ArchitectCodexEntries } from '@muses/writing-contracts'

export type SecretFinalizationReason = 'missing_schedule' | 'not_approved'

export interface SecretFinalizationTask {
  readonly entryId: string
  readonly entryName: string
  readonly reasons: readonly SecretFinalizationReason[]
}

export const SECRET_FINALIZATION_REASON_LABEL: Record<SecretFinalizationReason, string> = {
  missing_schedule: '未填写 revealSchedule',
  not_approved: '未作者确认',
}

/** 一 Secret 一卡，多 reasons 聚合；非 secret / 已完备 entry 不产生 task。 */
export function deriveSecretFinalizationTasks(
  entries: ArchitectCodexEntries,
): SecretFinalizationTask[] {
  const tasks: SecretFinalizationTask[] = []
  for (const entry of entries) {
    if (entry.kind !== 'secret') continue
    const reasons: SecretFinalizationReason[] = []
    if ((entry.data.revealSchedule?.trim() ?? '').length === 0) {
      reasons.push('missing_schedule')
    }
    if (!entry.data.authorApproved) {
      reasons.push('not_approved')
    }
    if (reasons.length > 0) {
      tasks.push({ entryId: entry.id, entryName: entry.name, reasons })
    }
  }
  return tasks
}
