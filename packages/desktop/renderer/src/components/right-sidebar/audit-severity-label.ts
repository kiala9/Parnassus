import type { AuditIssue } from '@muses/writing-contracts'

export const SEVERITY_LABEL: Record<AuditIssue['severity'], string> = {
  block: '阻断',
  warn: '警告',
  info: '提示',
}
