/**
 * OracleCard — film-style twin of PlannerFilmCard using shared film primitives.
 * Consent pending/declined stays on ToolCallCard (Message.tsx).
 * Done without artifact = failed archive (#99012). Running shows cancel when runId set (#98946 A).
 */
import { useState } from 'react'
import type { OracleReport, OracleReportArtifact } from '@muses/writing-contracts'
import type { ChatSegment, ToolCallChecklistItem } from '../../../../shared/session'
import { checklistFor } from './ToolCallCard'
import {
  FilmArchiveShell,
  FilmGlyphChevron,
  FilmLiveHeader,
  Filmstrip,
} from './film-card-primitives'

type ToolCallSegment = Extract<ChatSegment, { kind: 'toolCall' }>

function asArtifact(seg: ToolCallSegment): OracleReportArtifact | undefined {
  const a = seg.artifact
  if (a && a.kind === 'oracle-report' && a.report && typeof a.report === 'object') {
    return a as OracleReportArtifact
  }
  return undefined
}

function reportBadge(report: OracleReport | undefined): { label: string; warn: boolean } {
  const mode = report?.runMeta?.researchMode
  if (mode === 'offline') return { label: '未联网推断', warn: true }
  if (mode === 'partial') return { label: '部分完成', warn: true }
  return { label: '已出报告', warn: false }
}

function ReportSections({ report }: { report: OracleReport }) {
  return (
    <div className="oracle-report-sections" data-testid="oracle-report-sections">
      {report.trends.length > 0 && (
        <section>
          <h4>趋势</h4>
          <ul>
            {report.trends.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </section>
      )}
      {report.titles.length > 0 && (
        <section>
          <h4>对标 / 标题</h4>
          <ul>
            {report.titles.map((t, i) => (
              <li key={i}>
                {t.rank !== undefined ? `#${t.rank} ` : ''}
                {t.title}
                {t.hook ? ` — ${t.hook}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
      {report.recommendations.length > 0 && (
        <section>
          <h4>建议</h4>
          <ul>
            {report.recommendations.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </section>
      )}
      {report.sources.length > 0 && (
        <section>
          <h4>来源</h4>
          <ul>
            {report.sources.map((s) => (
              <li key={s.id}>
                [{s.id}] {s.title}
                {s.url ? ` · ${s.url}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
      {report.runMeta.usedServerTools.length > 0 && (
        <section>
          <h4>工具</h4>
          <p>{report.runMeta.usedServerTools.join(', ')}</p>
        </section>
      )}
    </div>
  )
}

const DEFAULT_STAGES: ToolCallChecklistItem[] = [
  { label: '检索', state: 'doing', detail: '榜单与资讯' },
  { label: '对标', state: 'pending', detail: '标题命中' },
  { label: '综合', state: 'pending', detail: '趋势与建议' },
]

export function OracleCard({ segment }: { segment: ToolCallSegment }) {
  const items = checklistFor(segment)
  const [expanded, setExpanded] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const total = items.length || 3
  const done = items.filter((it) => it.state === 'done').length
  const terminal = segment.state === 'done'
  const artifact = asArtifact(segment)
  const report = artifact?.report
  const runId = segment.runId
  const failedDone = terminal && !report

  const handleCancel = () => {
    if (!runId || cancelling) return
    setCancelling(true)
    void window.muses?.oracle
      .cancel({ runId })
      .catch(() => {})
      .finally(() => setCancelling(false))
  }

  if (!terminal) {
    return (
      <div className="pf-card" data-state={segment.state} data-agent="oracle">
        <FilmLiveHeader agent="oracle" task={segment.summary} done={done} total={total} />
        <Filmstrip
          items={items.length > 0 ? items : DEFAULT_STAGES}
          pendingCaption="待检索"
          doingCaption="检索中…"
        />
        {runId ? (
          <div className="pf-archive-acts" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="pf-act"
              data-testid="oracle-cancel"
              disabled={cancelling}
              onClick={handleCancel}
            >
              {cancelling ? '取消中…' : '取消'}
            </button>
          </div>
        ) : null}
      </div>
    )
  }

  // #99012: done without oracle-report artifact = explicit failed archive
  if (failedDone) {
    const errText = segment.resultText?.slice(0, 240) || 'Oracle 运行失败'
    return (
      <div data-agent="oracle" data-testid="oracle-failed-card">
        <FilmArchiveShell
          title="Oracle 失败"
          subtitle={segment.summary}
          badge="运行失败"
          badgeClassName="card-badge--warn"
          summary={errText}
          actions={<span className="pf-act" aria-hidden="true" />}
        />
      </div>
    )
  }

  const badge = reportBadge(report)
  const headline = report?.headline ?? segment.summary

  return (
    <div data-agent="oracle">
      <FilmArchiveShell
        title="Oracle 报告"
        subtitle={headline}
        badge={badge.label}
        badgeClassName={badge.warn ? 'card-badge--warn' : 'card-badge--neutral'}
        summary={report?.headline ?? segment.resultText?.slice(0, 160) ?? headline}
        actions={
          <button
            type="button"
            className="pf-act pf-act-expand"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? '收起报告' : '查看报告'}
            <FilmGlyphChevron />
          </button>
        }
        expandedBody={
          expanded ? (
            <>
              <Filmstrip
                items={
                  items.length > 0
                    ? items
                    : [
                        { label: '检索', state: 'done' },
                        { label: '对标', state: 'done' },
                        { label: '综合', state: 'done' },
                      ]
                }
              />
              {report ? <ReportSections report={report} /> : null}
            </>
          ) : null
        }
      />
    </div>
  )
}
