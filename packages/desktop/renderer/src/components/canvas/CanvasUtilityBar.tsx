import type { ChapterTagLite } from '../../../../shared/ipc-contract'
import { useBook } from '../../hooks/use-book'
import { IconExternalLink, IconGitBranch, IconSidebarRight, IconWorkflow } from '../icons'
import { PipelinePhaseChip } from '../status/PipelinePhaseChip'
import { BeginChapterButton } from './BeginChapterButton'

export interface CanvasUtilityBarProps {
  onToggleRightSidebar: () => void
  isRightSidebarVisible: boolean
  onTogglePipeline: () => void
  isPipelineOpen: boolean
  onBeginChapter: (chapter: number, tag: ChapterTagLite) => void
  runInFlight: boolean
  hasBookBible: boolean
}

export function CanvasUtilityBar({
  onToggleRightSidebar,
  isRightSidebarVisible,
  onTogglePipeline,
  isPipelineOpen,
  onBeginChapter,
  runInFlight,
  hasBookBible,
}: CanvasUtilityBarProps) {
  const { current } = useBook()
  const bookTitle = current?.bookTitle ?? '未打开书'
  const sessionTitle = current ? `第 ${(current.currentChapter ?? 0) + 1} 章` : '—'

  return (
    <div className="util-bar">
      <div className="util-bar-leading">
        <span className="util-ws">{bookTitle}</span>
        <span className="util-sep">/</span>
        <span className="util-session">{sessionTitle}</span>
      </div>
      <div className="util-bar-trailing">
        <BeginChapterButton
          onBegin={onBeginChapter}
          disabled={!hasBookBible || runInFlight}
          {...(!hasBookBible
            ? { disabledTooltip: '先在 Workshop 完成设定稿' }
            : {})}
        />
        <button
          className={`util-btn util-btn-pipeline${isPipelineOpen ? ' util-btn-active' : ''}`}
          onClick={onTogglePipeline}
          title="Muses Pipeline"
          aria-label="切换 Pipeline 浮窗"
        >
          <IconWorkflow size={13} />
          <PipelinePhaseChip />
        </button>
        <button className="util-btn" title="Git branch" aria-label="Git branch">
          <IconGitBranch size={13} />
          <span>main</span>
        </button>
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
