import { useRef, useState, useEffect } from 'react'
import { RsTabs } from './RsTabs'
import { MarkdownBody } from './markdown-body/MarkdownBody'
import { NoFileSelectedState } from './NoFileSelectedState'
import {
  EditorSelectionOverlay,
  useSelectionTracker,
} from './EditorSelectionOverlay'
import { EditorPromptPanel } from './EditorPromptPanel'
import { useEditorTabsContext } from '../../hooks/use-editor-tabs'
import { useFileContent } from '../../hooks/use-files'
import type { IpcRequest } from '../../../../shared/ipc-contract'

export interface EditorDivisionProps {
  bookId: string | null
}

function deriveExtract(
  relPath: string,
): IpcRequest['fs:read-file']['extract'] | undefined {
  const hashIdx = relPath.indexOf('#section=')
  if (hashIdx < 0) return undefined
  const section = relPath.slice(hashIdx + '#section='.length)
  const allowed: Array<NonNullable<IpcRequest['fs:read-file']['extract']>['section']> = [
    'storyFrame',
    'volumeMap',
    'roles',
    'bookRules',
    'pendingHooks',
  ]
  if (!allowed.includes(section as (typeof allowed)[number])) return undefined
  return { kind: 'bookbible-section', section: section as (typeof allowed)[number] }
}

function stripExtractSuffix(relPath: string): string {
  const idx = relPath.indexOf('#section=')
  return idx >= 0 ? relPath.slice(0, idx) : relPath
}

export function EditorDivision({ bookId }: EditorDivisionProps) {
  const { tabs, activeTabId, closeTab, setActive } = useEditorTabsContext()
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null
  const relPathForFs = activeTab ? stripExtractSuffix(activeTab.relPath) : null
  const extract = activeTab ? deriveExtract(activeTab.relPath) : undefined
  const { content, truncated, error, loading } = useFileContent(
    bookId,
    relPathForFs,
    extract,
  )

  const hostRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const [promptOpen, setPromptOpen] = useState(false)
  const [paneRect, setPaneRect] = useState<DOMRect | null>(null)
  const selection = useSelectionTracker(bodyRef, promptOpen)

  // paneRect is captured synchronously in onPrompt below (hotfix B3) so
  // PromptPanel mounts with a non-null paneRect on its first render —
  // eliminates the one-frame flash where useLayoutEffect would otherwise
  // reposition after paint.
  const togglePrompt = (): void => {
    if (!promptOpen && hostRef.current) {
      setPaneRect(hostRef.current.getBoundingClientRect())
    }
    setPromptOpen((o) => !o)
  }

  useEffect(() => {
    if (!selection.selRect && !promptOpen) return
    const clear = (): void => {
      window.getSelection()?.removeAllRanges()
      setPromptOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') clear()
    }
    const onDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (
        target.closest('.ed-toolbar') ||
        target.closest('.ed-prompt-panel') ||
        target.closest('.presets-menu') ||
        (bodyRef.current && bodyRef.current.contains(target))
      )
        return
      clear()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [selection.selRect, promptOpen])

  const rsTabs = tabs.map((t) => ({ id: t.id, title: t.title }))

  return (
    <div className="rs-editor-host" ref={hostRef}>
      <RsTabs
        tabs={rsTabs}
        activeId={activeTabId ?? ''}
        onSelect={setActive}
        onClose={closeTab}
        onAdd={undefined as unknown as () => void}
        allowEmpty
      />
      {activeTab && (
        <div className="rs-editor-meta">
          <span className="rs-editor-meta-title">{activeTab.title}</span>
          {!loading && content && (
            <>
              <span className="rs-editor-meta-dot">·</span>
              <span>{content.length.toLocaleString()} 字</span>
            </>
          )}
          {error && (
            <>
              <span className="rs-editor-meta-dot">·</span>
              <span className="rs-editor-meta-error">{error.message}</span>
            </>
          )}
        </div>
      )}
      {!activeTab && <NoFileSelectedState />}
      {activeTab && (
        <div className="rs-editor-body-wrap" ref={bodyRef}>
          <MarkdownBody
            relPath={relPathForFs ?? ''}
            content={content}
            truncated={truncated}
          />
        </div>
      )}
      <EditorSelectionOverlay
        selection={selection}
        promptOpen={promptOpen}
        onPrompt={togglePrompt}
      />
      {promptOpen && selection.selRect && (
        <EditorPromptPanel
          selectedText={selection.selText}
          anchorRect={selection.selRect}
          paneRect={paneRect}
          onClose={() => {
            setPromptOpen(false)
            window.getSelection()?.removeAllRanges()
          }}
        />
      )}
    </div>
  )
}
