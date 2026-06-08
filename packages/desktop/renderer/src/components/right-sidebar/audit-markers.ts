import type { AnchoredAuditLine } from '../../hooks/use-chapter-audit'
import type { AuditMarker, AuditMarkerSeverity } from './CodeEditor'

const SEVERITY_RANK: Record<AuditMarkerSeverity, number> = {
  block: 3,
  warn: 2,
  info: 1,
}

export function anchoredToAuditMarkers(anchored: AnchoredAuditLine[]): AuditMarker[] {
  return anchored.map(({ line, issues }) => {
    let severity: AuditMarkerSeverity = 'info'
    for (const issue of issues) {
      if (SEVERITY_RANK[issue.severity] > SEVERITY_RANK[severity]) {
        severity = issue.severity
      }
    }
    return { line, severity, count: issues.length }
  })
}
