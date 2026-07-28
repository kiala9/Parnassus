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
const SOURCE_PREVIEW_LIMIT = 8
const STRUCTURED_OUTPUT_FAILURE = '输出未通过结构化校验'

function asArtifact(seg: ToolCallSegment): OracleReportArtifact | undefined {
  const a = seg.artifact
  if (a && a.kind === 'oracle-report' && a.report && typeof a.report === 'object') {
    return a as OracleReportArtifact
  }
  return undefined
}

function reportBadge(report: OracleReport | undefined): { label: string; warn: boolean } {
  if (isReportAssemblyFailure(report)) return { label: '报告整理失败', warn: true }
  const mode = report?.runMeta?.researchMode
  if (mode === 'offline') return { label: '未联网推断', warn: true }
  if (mode === 'partial') return { label: '部分完成', warn: true }
  return { label: '已出报告', warn: false }
}

function isReportAssemblyFailure(report: OracleReport | undefined): boolean {
  return Boolean(
    report?.risks.includes(STRUCTURED_OUTPUT_FAILURE)
    || report?.runMeta?.degradeReason?.includes('structured validation'),
  )
}

function SourceItem({ source }: { source: OracleReport['sources'][number] }) {
  let host = ''
  if (source.url) {
    try {
      host = new URL(source.url).hostname.replace(/^www\./, '')
    } catch {
      host = ''
    }
  }
  return (
    <li className="oracle-report-source">
      <span className="oracle-report-source-id">{source.id}</span>
      <span className="oracle-report-source-copy">
        {source.url ? (
          <a href={source.url} target="_blank" rel="noreferrer">
            {source.title || host || source.url}
          </a>
        ) : (
          <span>{source.title}</span>
        )}
        {host ? <small>{host}</small> : null}
      </span>
    </li>
  )
}

function ReportSections({ report }: { report: OracleReport }) {
  const sourcePreview = report.sources.slice(0, SOURCE_PREVIEW_LIMIT)
  const remainingSources = report.sources.slice(SOURCE_PREVIEW_LIMIT)
  const assemblyFailed = isReportAssemblyFailure(report)

  return (
    <div className="oracle-report-sections" data-testid="oracle-report-sections">
      {assemblyFailed ? (
        <div className="oracle-report-warning" role="status">
          <strong>检索已完成，但报告没有整理成功</strong>
          <span>已保留实际调用的工具和来源；请确认 xAI OAuth 后重试。</span>
        </div>
      ) : null}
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
      {report.opportunities.length > 0 && (
        <section>
          <h4>机会</h4>
          <ul>
            {report.opportunities.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </section>
      )}
      {report.risks.filter((risk) => risk !== STRUCTURED_OUTPUT_FAILURE).length > 0 && (
        <section>
          <h4>风险</h4>
          <ul>
            {report.risks
              .filter((risk) => risk !== STRUCTURED_OUTPUT_FAILURE)
              .map((risk, i) => <li key={i}>{risk}</li>)}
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
      {report.openers.length > 0 && (
        <section>
          <h4>开篇方向</h4>
          <ul>
            {report.openers.map((opener, i) => (
              <li key={i}>
                {opener.angle}
                {opener.audience ? ` · ${opener.audience}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
      {report.sources.length > 0 && (
        <section className="oracle-report-sources">
          <h4>来源 <span>{report.sources.length}</span></h4>
          <ul className="oracle-report-source-list">
            {sourcePreview.map((source) => <SourceItem key={source.id} source={source} />)}
          </ul>
          {remainingSources.length > 0 ? (
            <details className="oracle-report-sources-more">
              <summary>其余 {remainingSources.length} 条来源</summary>
              <ul className="oracle-report-source-list">
                {remainingSources.map((source) => <SourceItem key={source.id} source={source} />)}
              </ul>
            </details>
          ) : null}
        </section>
      )}
      {report.runMeta.usedServerTools.length > 0 && (
        <section className="oracle-report-tools">
          <h4>工具</h4>
          <div>
            {report.runMeta.usedServerTools.map((tool) => <span key={tool}>{tool}</span>)}
          </div>
        </section>
      )}
      {assemblyFailed && report.narrative ? (
        <details className="oracle-report-raw">
          <summary>查看未整理的模型输出</summary>
          <pre>{report.narrative}</pre>
        </details>
      ) : null}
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
          <div className="oracle-live-actions">
            <button
              type="button"
              className="oracle-cancel-button"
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
  const assemblyFailed = isReportAssemblyFailure(report)
  const headline = assemblyFailed
    ? '检索已完成，报告整理失败'
    : report?.headline ?? segment.summary

  return (
    <div data-agent="oracle">
      <FilmArchiveShell
        title={assemblyFailed ? 'Oracle 检索结果' : 'Oracle 报告'}
        subtitle={headline}
        badge={badge.label}
        badgeClassName={badge.warn ? 'card-badge--warn' : 'card-badge--neutral'}
        summary={headline}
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
