import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { computeAnchor } from '@muses/writing-contracts'
import type { AuditIssue, AuditReport } from '@muses/writing-contracts'

export interface VisibleSeverities {
  block: boolean
  warn: boolean
  info: boolean
}

export interface AnchoredAuditLine {
  line: number
  issues: AuditIssue[]
}

export interface ChapterAudit {
  hasReport: boolean
  report: AuditReport | null
  anchored: AnchoredAuditLine[]
  unplaced: AuditIssue[]
  unresolvedCount: number
  loading: boolean
}

const DEBOUNCE_MS = 250

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

function isSeverityVisible(severity: AuditIssue['severity'], visible: VisibleSeverities): boolean {
  return visible[severity]
}

function buildChapterAudit(
  report: AuditReport | null,
  resolvedIds: readonly string[],
  localContent: string,
  visibleSeverities: VisibleSeverities,
): Omit<ChapterAudit, 'loading'> {
  if (!report) {
    return {
      hasReport: false,
      report: null,
      anchored: [],
      unplaced: [],
      unresolvedCount: 0,
    }
  }

  const resolved = new Set(resolvedIds)
  const openIssues = report.issues.filter(
    (issue) => !resolved.has(issue.id) && isSeverityVisible(issue.severity, visibleSeverities),
  )

  const byLine = new Map<number, AuditIssue[]>()
  const unplaced: AuditIssue[] = []

  for (const issue of openIssues) {
    const anchor = computeAnchor(issue.evidence, localContent)
    if (anchor.matchQuality === 'exact' || anchor.matchQuality === 'fuzzy') {
      const line = anchor.line ?? 1
      const bucket = byLine.get(line) ?? []
      bucket.push(issue)
      byLine.set(line, bucket)
    } else {
      unplaced.push(issue)
    }
  }

  const anchored = [...byLine.entries()]
    .sort(([a], [b]) => a - b)
    .map(([line, issues]) => ({ line, issues }))

  const unresolvedCount = report.issues.filter((issue) => !resolved.has(issue.id)).length

  return {
    hasReport: true,
    report,
    anchored,
    unplaced,
    unresolvedCount,
  }
}

export function useChapterAudit(
  bookId: string | null,
  chapter: number | null,
  localContent: string,
  visibleSeverities: VisibleSeverities,
): ChapterAudit & {
  refetch: () => Promise<void>
  markResolved: (issueId: string) => void
  unmarkResolved: (issueId: string) => void
  syncResolvedIds: (resolvedIds: string[]) => void
} {
  const [report, setReport] = useState<AuditReport | null>(null)
  const [resolvedIds, setResolvedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const fetchGen = useRef(0)

  const debouncedContent = useDebouncedValue(localContent, DEBOUNCE_MS)

  const load = useCallback(async () => {
    if (!bookId || chapter == null) {
      setReport(null)
      setResolvedIds([])
      setLoading(false)
      return
    }

    const gen = ++fetchGen.current
    setLoading(true)
    try {
      const res = await window.muses.audit.readChapter({ bookId, chapter })
      if (gen !== fetchGen.current) return
      setReport(res.report)
      setResolvedIds(res.resolvedIds)
    } catch {
      if (gen !== fetchGen.current) return
      setReport(null)
      setResolvedIds([])
    } finally {
      if (gen === fetchGen.current) setLoading(false)
    }
  }, [bookId, chapter])

  useEffect(() => {
    void load()
  }, [load])

  const derived = useMemo(
    () => buildChapterAudit(report, resolvedIds, debouncedContent, visibleSeverities),
    [report, resolvedIds, debouncedContent, visibleSeverities],
  )

  const markResolved = useCallback((issueId: string) => {
    setResolvedIds((prev) => (prev.includes(issueId) ? prev : [...prev, issueId]))
  }, [])

  const unmarkResolved = useCallback((issueId: string) => {
    setResolvedIds((prev) => prev.filter((id) => id !== issueId))
  }, [])

  const syncResolvedIds = useCallback((ids: string[]) => {
    setResolvedIds(ids)
  }, [])

  return {
    ...derived,
    loading,
    refetch: load,
    markResolved,
    unmarkResolved,
    syncResolvedIds,
  }
}
