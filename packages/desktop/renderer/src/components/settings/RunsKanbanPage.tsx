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

  const renderCard = (run: LiveRun, isCollapsed = false) => {
    const badge = getBadgeDetails(run.type)
    const BadgeIcon = badge.Icon
    const title = getBookTitle(run.bookId)

    return (
      <div
        key={run.id}
        className={`agk-card${isCollapsed ? ' done-collapsed' : ''}`}
        data-lane={run.status}
      >
        <div className="agk-card-top">
          <span className={`agk-badge ${badge.className}`}>
            <BadgeIcon size={10} />
            {badge.label}
          </span>
          <span className="agk-runid">#{run.id.slice(0, 4)}</span>
        </div>

        <div className="agk-target">
          <span className="ch">{title} · </span>
          {run.type === 'chapter-write' || run.type === 'revise' || run.type === 'audit-gate' ? (
            `第 ${run.chapter} 章`
          ) : run.type === 'outline-planner' ? (
            `大纲推演 · ${run.mode}`
          ) : run.type === 'generate-plan' ? (
            `生成计划 · 节点 ${run.runningNodeId ?? ''}`
          ) : run.type === 'continuity-audit' ? (
            `连续性审校${run.chapter ? ` · 第 ${run.chapter} 章` : ''}`
          ) : run.type === 'bookbible' ? (
            `书包 bootstrap · ${run.kind}`
          ) : (
            '智能体运行'
          )}
        </div>

        {!isCollapsed && run.phase && (
          <div className="agk-stage">
            <span className="sdot"></span>
            阶段 <span className="sval mono">{run.phase}</span>
          </div>
        )}

        {!isCollapsed && run.status === 'blocked' && run.blockReason && (
          (() => {
            const block = getBlockDetails(run.blockReason)
            return (
              <div className={`agk-block${run.blockReason === 'stale-base' ? ' stale' : ''}`}>
                <IconAlertTriangle size={13} />
                <div>
                  <span className="br-k">{block.title}</span>
                  <span className="br-d">{block.desc}</span>
                </div>
              </div>
            )
          })()
        )}

        {!isCollapsed && run.status === 'failed' && run.error && (
          <div className="agk-fail">
            <IconX size={13} />
            errored · {run.error}
          </div>
        )}

        {!isCollapsed && (
          <div className="agk-meta">
            <div className="agk-metric">
              <span className="mk">
                {run.status === 'done' || run.status === 'failed' ? 'ended' : 'elapsed'}
              </span>
              <span className="mv">
                {run.status === 'done' || run.status === 'failed'
                  ? (run.endedAt ? formatEndedAgo(currentTime - run.endedAt) : '—')
                  : formatDuration(currentTime - run.startedAt)}
              </span>
            </div>
            {run.tokens !== undefined && (
              <div className="agk-metric">
                <span className="mk">tokens</span>
                <span className="mv">{run.tokens.toLocaleString()}</span>
              </div>
            )}
          </div>
        )}

        {!isCollapsed && run.status !== 'done' && (
          <div className="agk-acts">
            {run.status === 'running' && (
              <button
                className="agk-btn danger"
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
                  className="agk-btn go"
                  onClick={() => handleAction(run.id, 'unblock')}
                  disabled={!!disabledActions[`${run.id}-unblock`]}
                  title={disabledActions[`${run.id}-unblock`]}
                >
                  <IconPlay size={12} />
                  解阻塞
                </button>
                <button
                  className="agk-btn danger"
                  onClick={() => handleAction(run.id, 'abort')}
                  disabled={!!disabledActions[`${run.id}-abort`]}
                  title={disabledActions[`${run.id}-abort`]}
                >
                  <IconX size={12} />
                  中止
                </button>
              </>
            )}
            {run.status === 'failed' && (
              <button
                className="agk-btn primary"
                onClick={() => handleAction(run.id, 'retry')}
                disabled={!!disabledActions[`${run.id}-retry`]}
                title={disabledActions[`${run.id}-retry`]}
              >
                <IconRetry size={12} />
                重试
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="agk-board">
      {/* ── Lane: 运行中 ── */}
      <div className="agk-col" data-lane="running">
        <div className="agk-col-head">
          <span className="c-status-dot c-status-dot--info"></span>
          <div>
            <div className="agk-col-title">运行中</div>
            <div className="agk-col-sub">Running</div>
          </div>
          <span className="agk-col-count">{runningRuns.length}</span>
        </div>
        <div className="agk-col-body">
          {runningRuns.length === 0 ? (
            <div className="agk-empty">
              <span className="ei"><IconPlay size={16} /></span>
              <span className="et">无运行中的任务</span>
              <span className="ed">当前没有正在执行的智能体管线。</span>
            </div>
          ) : (
            runningRuns.map((r) => renderCard(r))
          )}
        </div>
      </div>

      {/* ── Lane: 阻塞 (安全阀落点) ── */}
      <div className="agk-col" data-lane="blocked">
        <div className="agk-col-head">
          <span className="c-status-dot c-status-dot--warn"></span>
          <div>
            <div className="agk-col-title">阻塞</div>
            <div className="agk-col-sub">Blocked · 安全阀</div>
          </div>
          <span className="agk-col-count">{blockedRuns.length}</span>
        </div>
        <div className="agk-col-body">
          {blockedRuns.length === 0 ? (
            <div className="agk-empty">
              <span className="ei"><IconShield size={16} /></span>
              <span className="et">无阻塞中的任务</span>
              <span className="ed">没有因为安全阀或人工审批暂停的任务。</span>
            </div>
          ) : (
            blockedRuns.map((r) => renderCard(r))
          )}
        </div>
      </div>

      {/* ── Lane: 完成 / 失败 ── */}
      <div className="agk-col" data-lane="done">
        <div className="agk-col-head">
          <span className="c-status-dot c-status-dot--success"></span>
          <div>
            <div className="agk-col-title">完成 / 失败</div>
            <div className="agk-col-sub">Done · Failed</div>
          </div>
          <span className="agk-col-count">{completedRuns.length}</span>
          <button
            className="agk-col-fold-btn"
            onClick={() => setIsCompletedFolded(!isCompletedFolded)}
            title={isCompletedFolded ? '展开卡片' : '折叠卡片'}
            aria-label={isCompletedFolded ? '展开' : '折叠'}
          >
            {isCompletedFolded ? <IconChevronRight size={14} /> : <IconChevronDown size={14} />}
          </button>
        </div>
        <div className="agk-col-body">
          {completedRuns.length === 0 ? (
            <div className="agk-empty">
              <span className="ei"><IconCheck size={16} /></span>
              <span className="et">无历史任务记录</span>
              <span className="ed">最近 5 分钟内没有完成或失败的管线。</span>
            </div>
          ) : (
            completedRuns.map((r) => renderCard(r, isCompletedFolded))
          )}
        </div>
      </div>
    </div>
  )
}
