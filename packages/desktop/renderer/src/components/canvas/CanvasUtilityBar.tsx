import type { ChapterTagLite } from '../../../../shared/ipc-contract'
import { useBook } from '../../hooks/use-book'
import { IconBook, IconExternalLink, IconFileText, IconSidebarRight, IconSparkle, IconWorkflow } from '../icons'
import { PipelinePhaseChip } from '../status/PipelinePhaseChip'
import {
  BeginChapterButton,
  type StagedChapterRun,
} from './BeginChapterButton'
import { RoutingButton } from './RoutingButton'
import { useNotificationFeed } from './notifications/use-notification-feed.js'

export interface CanvasUtilityBarProps {
  onToggleRightSidebar: () => void
  isRightSidebarVisible: boolean
  onTogglePipeline: () => void
  isPipelineOpen: boolean
  isRoutingOpen: boolean
  onToggleRouting: () => void
  onBeginChapter: (chapter: number, tag: ChapterTagLite) => void
  runInFlight: boolean
  runningChapter?: number | null | undefined
  hasBookBible: boolean
  /**
   * P2-8: re-enter the ArchitectWorkshop after final has been set, to swap
   * the chosen draft or re-edit. Button shows iff hasBookBible === true AND
   * currentChapter === null (i.e. Chapter 1 not started — Pipeline locks
   * bookBible once chapter > 0). Pass undefined to hide.
   */
  onReopenWorkshop?: () => void
  /**
   * P8-1: Open the outline-workshop (Timeline / Kanban surfaces for
   * outline-driven authoring). Shown after bookBible is final.
   */
  onOpenOutlineWorkshop?: () => void
  /**
   * P8 bugfix B6: standalone Codex management surface. Scratchpad keeps its
   * compact view, but authors need a primary create/edit/delete entry point.
   */
  onOpenCodex?: () => void
  stagedRuns?: ReadonlyArray<StagedChapterRun>
  onResumeStagedRun?: (chapter: number) => void
}

export function CanvasUtilityBar({
  onToggleRightSidebar,
  isRightSidebarVisible,
  onTogglePipeline,
  isPipelineOpen,
  isRoutingOpen,
  onToggleRouting,
  onBeginChapter,
  runInFlight,
  runningChapter,
  hasBookBible,
  onReopenWorkshop,
  onOpenOutlineWorkshop,
  onOpenCodex,
  stagedRuns,
  onResumeStagedRun,
}: CanvasUtilityBarProps) {
  const { current } = useBook()
  const bookTitle = current?.bookTitle ?? '未打开书'
  const sessionTitle = current ? `第 ${(current.currentChapter ?? 0) + 1} 章` : '—'
  // Reopen-workshop button only when:
  //   - parent gave us a handler (chat-view layer wants this affordance)
  //   - bookBible is final
  //   - Chapter 1 has NOT started (currentChapter === null; pipeline rejects
  //     bookBible swap once chapter > 0)
  const canReopenWorkshop =
    onReopenWorkshop !== undefined &&
    hasBookBible &&
    (current?.currentChapter ?? null) === null

  return (
    <div className="util-bar">
      <div className="util-bar-leading">
        <span className="util-ws">{bookTitle}</span>
        <span className="util-sep">/</span>
        <span className="util-session">{sessionTitle}</span>
      </div>
      <div className="util-bar-trailing">
        {canReopenWorkshop && (
          <button
            className="util-btn"
            onClick={onReopenWorkshop}
            title="第 1 章开始前可重选设定稿 / 重编辑 / 重审"
          >
            <IconSparkle size={13} />
            <span>重审设定稿</span>
          </button>
        )}
        {onOpenOutlineWorkshop && hasBookBible && (
          <button
            className="util-btn"
            onClick={onOpenOutlineWorkshop}
            title="大纲工坊 — Timeline / Kanban"
          >
            <IconFileText size={13} />
            <span>大纲工坊</span>
          </button>
        )}
        {onOpenCodex && hasBookBible && (
          <button
            className="util-btn"
            onClick={onOpenCodex}
            title="管理秘典"
          >
            <IconBook size={13} />
            <span>秘典</span>
          </button>
        )}
        <BeginChapterButton
          onBegin={onBeginChapter}
          disabled={!hasBookBible || runInFlight}
          pipelineRunning={runInFlight}
          runningChapter={runningChapter}
          {...(stagedRuns !== undefined ? { stagedRuns } : {})}
          {...(onResumeStagedRun !== undefined ? { onResume: onResumeStagedRun } : {})}
          {...(!hasBookBible
            ? { disabledTooltip: '先在 Workshop 完成设定稿' }
            : {})}
        />
        <PipelineConsoleButton
          isPipelineOpen={isPipelineOpen}
          onTogglePipeline={onTogglePipeline}
        />
        <RoutingButton isRoutingOpen={isRoutingOpen} onToggleRouting={onToggleRouting} />
        <button
          className="util-btn util-btn-icon"
          title="在编辑器中打开"
          aria-label="在编辑器中打开"
        >
          <IconExternalLink size={13} />
        </button>
        <button
          className={`util-btn util-btn-icon${isRightSidebarVisible ? ' util-btn-active' : ''}`}
          onClick={onToggleRightSidebar}
          title="切换右侧栏"
          aria-label="切换右侧栏"
        >
          <IconSidebarRight size={13} />
        </button>
      </div>
    </div>
  )
}

/** Pipeline / Console trigger with nonintrusive unread dot+count (P9·SEED). */
function PipelineConsoleButton({
  isPipelineOpen,
  onTogglePipeline,
}: {
  isPipelineOpen: boolean
  onTogglePipeline: () => void
}) {
  const { unreadCount } = useNotificationFeed()
  return (
    <button
      className={`util-btn util-btn-pipeline${isPipelineOpen ? ' util-btn-active' : ''}`}
      onClick={onTogglePipeline}
      title={
        unreadCount > 0
          ? `Muses Pipeline · ${unreadCount} 条待处理`
          : 'Muses Pipeline'
      }
      aria-label={
        unreadCount > 0
          ? `切换 Pipeline 浮窗，${unreadCount} 条未读通知`
          : '切换 Pipeline 浮窗'
      }
    >
      <IconWorkflow size={13} />
      <PipelinePhaseChip unreadCount={unreadCount} />
      {unreadCount > 0 && (
        <span className="util-pipeline-unread" aria-hidden="true">
          {unreadCount > 9 ? '9+' : unreadCount}
        </span>
      )}
    </button>
  )
}
