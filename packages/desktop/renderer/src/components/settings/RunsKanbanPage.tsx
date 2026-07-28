import { useState, useEffect, useMemo } from 'react'
import { useLiveRuns } from '../../hooks/use-live-runs'
import { useBook } from '../../hooks/use-book'
import type { LiveRun, LiveRunCommand } from '../../../../shared/ipc-contract'
import {
  IconX,
  IconPlay,
  IconRetry,
  IconEdit,
  IconLibrary,
  IconCheck,
  IconShield,
  IconBook,
  IconChevronDown,
  IconChevronRight,
  IconAlertTriangle,
  IconActivity,
  IconExternalLink,
} from '../icons'

export interface RunsKanbanPageProps {
  onClose: () => void
}

export function RunsKanbanPage({ onClose }: RunsKanbanPageProps) {
  const { runs, command } = useLiveRuns()
  const { current: currentBook, recent: recentBooks } = useBook()
  
  const [disabledActions, setDisabledActions] = useState<Record<string, string>>({})
  const [isCompletedFolded, setIsCompletedFolded] = useState(false)
  const [currentTime, setCurrentTime] = useState(Date.now())

  // Force re-renders every 5 seconds to update elapsed time and TTL filtering
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Date.now())
    }, 5000)
    return () => clearInterval(timer)
  }, [])

  // minor#2: a disabled-action lock reflects a run's state at click time (e.g.
  // retry disabled while no pending resolver exists). Clear locks whenever the
  // registry updates so a resolved condition re-enables the button instead of
  // sticking until the page remounts.
  useEffect(() => {
    setDisabledActions({})
  }, [runs])

  const getBookTitle = (bookId: string) => {
    if (currentBook && currentBook.bookId === bookId) return currentBook.bookTitle
    const found = recentBooks.find((b) => b.bookId === bookId)
    return found ? found.bookTitle : bookId
  }

  // Lane grouping
  const runningRuns = useMemo(() => {
    return runs.filter((r) => r.status === 'running')
  }, [runs])

  const blockedRuns = useMemo(() => {
    return runs.filter((r) => r.status === 'blocked')
  }, [runs])

  const completedRuns = useMemo(() => {
    return runs
      .filter((r) => r.status === 'done' || r.status === 'failed')
      .filter((r) => (r.endedAt ? currentTime - r.endedAt < 5 * 60 * 1000 : true))
      .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
      .slice(0, 20)
  }, [runs, currentTime])

  const handleAction = async (runId: string, cmd: LiveRunCommand) => {
    const result = await command(runId, cmd)
    if (result.kind === 'done') {
      // Done - No operation needed, registry will update and emit event
    } else if (result.kind === 'surface') {
      onClose()
      const route = result.route
      if (route.name === 'openReviseGate') {
        window.dispatchEvent(
          new CustomEvent('parnassus:open-revise-gate', { detail: { runId: route.runId } })
        )
      } else if (route.name === 'openContinuityGate') {
        window.dispatchEvent(
          new CustomEvent('parnassus:open-continuity-gate', { detail: { runId: route.runId } })
        )
      } else if (route.name === 'openWorkshopProposal') {
        window.dispatchEvent(
          new CustomEvent('parnassus:open-workshop-proposal', { detail: { proposalId: route.proposalId } })
        )
      }
    } else if (result.kind === 'disabled' || result.kind === 'error') {
      // SP-K T6: command errors surface through the same lock/title mechanism
      // as disabled actions (no new UI vocabulary).
      setDisabledActions((prev) => ({
        ...prev,
        [`${runId}-${cmd}`]: result.reason,
      }))
    }
  }

  const formatDuration = (ms: number) => {
    const totalSecs = Math.floor(ms / 1000)
    if (totalSecs < 60) return `${totalSecs}s`
    const mins = Math.floor(totalSecs / 60)
    const secs = totalSecs % 60
    return `${mins}m ${secs.toString().padStart(2, '0')}s`
  }

  const formatEndedAgo = (ms: number) => {
    const totalSecs = Math.floor(ms / 1000)
    if (totalSecs < 60) return '刚刚'
    const mins = Math.floor(totalSecs / 60)
    if (mins < 60) return `${mins}分钟前`
    return '较早前'
  }

  const getBadgeDetails = (type: LiveRun['type']) => {
    switch (type) {
      case 'chapter-write':
        return { label: '章节写作', className: 't-write', Icon: IconEdit }
      case 'outline-planner':
        return { label: '大纲', className: 't-outline', Icon: IconLibrary }
      case 'generate-plan':
        return { label: '生成计划', className: 't-genplan', Icon: IconCheck }
      case 'revise':
        return { label: '重述', className: 't-reroll', Icon: IconRetry }
      case 'continuity-audit':
        return { label: '连续性审校', className: 't-audit', Icon: IconShield }
      case 'audit-gate':
        return { label: '审计 gate', className: 't-audit', Icon: IconShield }
      case 'bookbible':
        return { label: 'BookBible', className: 't-write', Icon: IconBook }
      default:
        return { label: '未知', className: 't-outline', Icon: IconLibrary }
    }
  }

  const getBlockDetails = (reason?: string) => {
    switch (reason) {
      case 'pending-proposal':
        return {
          title: '待审提案 pending',
          desc: '产出大纲/修订提案，等你勾选跳过 / 接受 / 回退后再推进。',
        }
      case 'awaiting-gate':
        return {
          title: '等 gate 审批',
          desc: '连续性/写作审校查出未结清议题，卡住，须逐条接受/解决方可继续。',
        }
      case 'stale-base':
        return {
          title: '版本冲突 stale-base',
          desc: '所依据的大纲版本已被改写，须采用新版重跑或保留本章。',
        }
      case 'stalled':
      default:
        return {
          title: '运行挂起 stalled',
          desc: '运行已挂起，需要手动解阻塞或取消。',
        }
    }
  }

  const getRunSubject = (run: LiveRun): string => {
    switch (run.type) {
      case 'chapter-write':
      case 'revise':
      case 'audit-gate':
        return `第 ${run.chapter} 章`
      case 'outline-planner':
        return `大纲推演 · ${run.mode}`
      case 'generate-plan':
        return `生成计划 · 节点 ${run.runningNodeId ?? ''}`
      case 'continuity-audit':
        return `连续性审校${run.chapter ? ` · 第 ${run.chapter} 章` : ''}`
      case 'bookbible':
        return `书包 bootstrap · ${run.kind}`
      default:
        return '智能体运行'
    }
  }

  const getUnblockAction = (reason?: string): {
    label: string
    Icon: typeof IconPlay
  } => {
    switch (reason) {
      case 'pending-proposal':
      case 'awaiting-gate':
        return { label: '前往处理', Icon: IconExternalLink }
      case 'stale-base':
        return { label: '处理冲突', Icon: IconExternalLink }
      case 'stalled':
      default:
        return { label: '解阻塞', Icon: IconPlay }
    }
  }

  const renderActiveCard = (run: LiveRun) => {
    const badge = getBadgeDetails(run.type)
    const BadgeIcon = badge.Icon
    const title = getBookTitle(run.bookId)
    const unblockAction = getUnblockAction(run.blockReason)
    const UnblockIcon = unblockAction.Icon

    return (
      <article
        key={run.id}
        className={`lrk-card lrk-card--${run.status}`}
        data-lane={run.status}
      >
        <div className="lrk-card-top">
          {run.status === 'running' && (
            <span className="c-status-dot c-status-dot--info lrk-live-signal" aria-hidden="true" />
          )}
          <span className={`lrk-type-badge ${badge.className}`}>
            <BadgeIcon size={10} />
            {badge.label}
          </span>
          <span className="lrk-runid">#{run.id.slice(0, 4)}</span>
        </div>

        <h3 className="lrk-card-title">
          <span>{title} · </span>
          {getRunSubject(run)}
        </h3>

        {run.phase && (
          <div className="lrk-stage">
            <IconActivity size={11} />
            <span className="lrk-stage-value">{run.phase}</span>
            <span className="lrk-stage-state">
              {run.status === 'running' ? 'LIVE' : 'PAUSED'}
            </span>
          </div>
        )}

        {run.status === 'blocked' && run.blockReason && (
          (() => {
            const block = getBlockDetails(run.blockReason)
            return (
              <div className={`lrk-block${run.blockReason === 'stale-base' ? ' is-stale' : ''}`}>
                <IconAlertTriangle size={13} />
                <div className="lrk-block-copy">
                  <strong>{block.title}</strong>
                  <span>{block.desc}</span>
                </div>
              </div>
            )
          })()
        )}

        <div className="lrk-card-footer">
          <div className="lrk-metrics">
            <div className="lrk-metric">
              <span>ELAPSED</span>
              <strong>{formatDuration(currentTime - run.startedAt)}</strong>
            </div>
            {run.tokens !== undefined && (
              <div className="lrk-metric">
                <span>TOKENS</span>
                <strong>{run.tokens.toLocaleString()}</strong>
              </div>
            )}
          </div>
          <div className="lrk-actions">
            {run.status === 'running' && (
              <button
                className="lrk-btn lrk-btn--danger"
                onClick={() => handleAction(run.id, 'abort')}
                disabled={!!disabledActions[`${run.id}-abort`]}
                title={disabledActions[`${run.id}-abort`]}
              >
                <IconX size={12} />
                中止
              </button>
            )}
            {run.status === 'blocked' && (
              <>
                <button
                  className="lrk-btn lrk-btn--danger"
                  onClick={() => handleAction(run.id, 'abort')}
                  disabled={!!disabledActions[`${run.id}-abort`]}
                  title={disabledActions[`${run.id}-abort`]}
                >
                  <IconX size={12} />
                  中止
                </button>
                <button
                  className="lrk-btn lrk-btn--go"
                  onClick={() => handleAction(run.id, 'unblock')}
                  disabled={!!disabledActions[`${run.id}-unblock`]}
                  title={disabledActions[`${run.id}-unblock`]}
                >
                  <UnblockIcon size={12} />
                  {unblockAction.label}
                </button>
              </>
            )}
          </div>
        </div>
      </article>
    )
  }

  const renderHistoryRow = (run: LiveRun) => {
    const badge = getBadgeDetails(run.type)
    const title = getBookTitle(run.bookId)
    const isFailed = run.status === 'failed'

    return (
      <article
        key={run.id}
        className={`lrk-history-row${isFailed ? ' is-failed' : ''}`}
        data-lane={run.status}
      >
        <span className={`lrk-history-icon${isFailed ? ' is-failed' : ''}`}>
          {isFailed ? <IconX size={11} /> : <IconCheck size={11} />}
        </span>
        <span className="lrk-history-copy">
          <strong>
            {title} · {getRunSubject(run)}
          </strong>
          <span>
            {`#${run.id.slice(0, 4)} · ${badge.label}${
              run.tokens !== undefined ? ` · ${run.tokens.toLocaleString()} tokens` : ''
            }`}
          </span>
        </span>
        <span className="lrk-history-time">
          {run.endedAt ? formatEndedAgo(currentTime - run.endedAt) : '刚刚'}
        </span>
        {isFailed && run.error && (
          <span className="lrk-history-error">{run.error}</span>
        )}
        {isFailed && (
          <button
            className="lrk-btn lrk-btn--retry lrk-history-retry"
            onClick={() => handleAction(run.id, 'retry')}
            disabled={!!disabledActions[`${run.id}-retry`]}
            title={disabledActions[`${run.id}-retry`]}
          >
            <IconRetry size={11} />
            重试
          </button>
        )}
      </article>
    )
  }

  const failedRuns = completedRuns.filter((run) => run.status === 'failed')
  const boardNotice = blockedRuns.length > 0
    ? {
        tone: 'warn',
        text: `${blockedRuns.length} 个安全阀正在等待处理。`,
      }
    : failedRuns.length > 0
      ? {
          tone: 'fail',
          text: `${failedRuns.length} 个任务最近失败，可在结果栏中重试。`,
        }
      : runningRuns.length > 0
        ? {
            tone: 'live',
            text: `${runningRuns.length} 个任务正在运行，当前没有安全阀需要处理。`,
          }
        : {
            tone: 'quiet',
            text: '当前清静。新任务启动后会自动出现在看板中。',
          }

  return (
    <div className="lrk-shell">
      <div className="lrk-toolbar">
        <div className={`lrk-notice lrk-notice--${boardNotice.tone}`} role="status">
          <span className="lrk-notice-dot" aria-hidden="true" />
          <span>{boardNotice.text}</span>
        </div>
        <div className="lrk-tools">
          <span className="lrk-sync"><IconActivity size={11} />实时同步</span>
          <button
            className="lrk-tool-btn"
            onClick={() => setIsCompletedFolded(!isCompletedFolded)}
            disabled={completedRuns.length === 0}
            aria-expanded={!isCompletedFolded}
          >
            {isCompletedFolded ? <IconChevronRight size={12} /> : <IconChevronDown size={12} />}
            {isCompletedFolded ? '展开结果' : '折叠结果'}
          </button>
        </div>
      </div>

      <div className="lrk-board">
        <section className="lrk-lane" data-lane="running">
          <header className="lrk-lane-head">
            <span className="lrk-lane-mark">
              <span className="c-status-dot c-status-dot--info" aria-hidden="true" />
              <IconPlay size={12} />
            </span>
            <span className="lrk-lane-heading">
              <strong>运行中</strong>
              <small>RUNNING · CURRENT WORK</small>
            </span>
            <span className="lrk-lane-count">{runningRuns.length}</span>
          </header>
          <div className="lrk-lane-body">
            {runningRuns.length === 0 ? (
              <div className="lrk-empty">
                <span className="lrk-empty-icon"><IconPlay size={16} /></span>
                <strong>没有正在运行的管线</strong>
                <span>从章节写作、大纲推演或审计入口发起任务后，它会出现在这里。</span>
              </div>
            ) : (
              <>
                {runningRuns.map(renderActiveCard)}
                <div className="lrk-lane-footnote">
                  运行态仅展示当前阶段与生命信号，更多调用明细留在日志。
                </div>
              </>
            )}
          </div>
        </section>

        <section className="lrk-lane" data-lane="blocked">
          <header className="lrk-lane-head">
            <span className="lrk-lane-mark">
              <span className="c-status-dot c-status-dot--warn" aria-hidden="true" />
              <IconShield size={12} />
            </span>
            <span className="lrk-lane-heading">
              <strong>等待你</strong>
              <small>BLOCKED · HUMAN SAFETY GATE</small>
            </span>
            <span className="lrk-lane-count">{blockedRuns.length}</span>
          </header>
          <div className="lrk-lane-body">
            {blockedRuns.length === 0 ? (
              <div className="lrk-empty">
                <span className="lrk-empty-icon"><IconShield size={16} /></span>
                <strong>没有待处理的安全阀</strong>
                <span>当前没有提案、审计问题或版本冲突需要你判断。</span>
              </div>
            ) : (
              <>
                {blockedRuns.map(renderActiveCard)}
                <div className="lrk-lane-footnote">
                  阻塞不是错误。这里仅收纳必须由作者作出判断的安全阀。
                </div>
              </>
            )}
          </div>
        </section>

        <section className="lrk-lane" data-lane="history">
          <header className="lrk-lane-head">
            <span className="lrk-lane-mark">
              <span className="c-status-dot c-status-dot--success" aria-hidden="true" />
              <IconCheck size={12} />
            </span>
            <span className="lrk-lane-heading">
              <strong>最近结果</strong>
              <small>DONE · FAILED · LAST 5 MIN</small>
            </span>
            <span className="lrk-lane-meta">
              <span className="lrk-lane-count">{completedRuns.length}</span>
              <button
                className="lrk-fold-btn"
                onClick={() => setIsCompletedFolded(!isCompletedFolded)}
                disabled={completedRuns.length === 0}
                title={isCompletedFolded ? '展开结果' : '折叠结果'}
                aria-label={isCompletedFolded ? '展开' : '折叠'}
                aria-expanded={!isCompletedFolded}
              >
                {isCompletedFolded
                  ? <IconChevronRight size={13} />
                  : <IconChevronDown size={13} />}
              </button>
            </span>
          </header>
          <div className="lrk-lane-body">
            {completedRuns.length === 0 ? (
              <div className="lrk-empty">
                <span className="lrk-empty-icon"><IconCheck size={16} /></span>
                <strong>最近 5 分钟没有结果</strong>
                <span>已完成与失败的任务会短暂停留，便于确认结果或立即重试。</span>
              </div>
            ) : (
              <>
                <div className={`lrk-history-list${isCompletedFolded ? ' is-folded' : ''}`}>
                  {completedRuns.map(renderHistoryRow)}
                </div>
                <div className="lrk-lane-footnote">
                  结果到期后自动离开看板，完整记录仍保留在日志。
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
