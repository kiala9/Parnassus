import { useRef, useState, useEffect } from 'react'
import { RsTabs } from './RsTabs'
import { MarkdownBody } from './markdown-body/MarkdownBody'
import { NoFileSelectedState } from './NoFileSelectedState'
import {
  EditorSelectionOverlay,
  type SelectionState,
  type SelectionRect,
} from './EditorSelectionOverlay'
import { EditorPromptPanel } from './EditorPromptPanel'
import { CodeEditor, type CodeEditorApi } from './CodeEditor'
import { EditorRewriteOverlay } from './EditorRewriteOverlay'
import { useEditorTabsContext } from '../../hooks/use-editor-tabs'
import { useFileContent } from '../../hooks/use-files'
import { useFileWrite, selfWrittenFingerprints } from '../../hooks/use-file-write'
import { useChapterLock, parseChapterNumber } from '../../hooks/use-chapter-lock'
import { useEditorRewrite } from '../../hooks/use-editor-rewrite'
import type { IpcRequest, Prompt } from '../../../../shared/ipc-contract'
import { useEditorPresets } from '../../contexts/PromptsContext'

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

const EMPTY: SelectionState = { selRect: null, selText: '', selRects: [] }

type PromptWithDispatch = Prompt & { dispatch?: 'rewrite' | 'compose' }

function editorPromptDispatch(prompt: Prompt | undefined): 'rewrite' | 'compose' {
  const withDispatch = prompt as PromptWithDispatch | undefined
  if (withDispatch?.dispatch === 'compose' || withDispatch?.dispatch === 'rewrite') {
    return withDispatch.dispatch
  }

  const id = prompt?.id.toLowerCase() ?? ''
  const label = prompt?.label ?? ''
  const desc = prompt?.desc ?? ''

  if (
    id === 'critique' ||
    id === 'continue' ||
    label.includes('评点') ||
    label.includes('续写') ||
    desc.includes('不修改') ||
    desc.includes('接着')
  ) {
    return 'compose'
  }

  return 'rewrite'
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

  const isChapterFile = activeTab && /^\.swarm[\\/]chapters[\\/]\d{4}[\\/]text\.md$/.test(activeTab.relPath)

  const hostRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const editorApiRef = useRef<CodeEditorApi | null>(null)
  
  const [promptOpen, setPromptOpen] = useState(false)
  const [paneRect, setPaneRect] = useState<DOMRect | null>(null)
  const [editorSelection, setEditorSelection] = useState<
    { from: number; to: number; text: string; rect: SelectionRect } | null
  >(null)
  
  const nativeSelection = useSelectionTracker(bodyRef, promptOpen)

  const activeSelection = isChapterFile
    ? (editorSelection
        ? {
            selRect: editorSelection.rect,
            selText: editorSelection.text,
            selRects: [editorSelection.rect],
          }
        : EMPTY)
    : nativeSelection

  // Hooks for edit mode
  const write = useFileWrite(bookId, relPathForFs)
  const rewrite = useEditorRewrite({ editorApi: editorApiRef.current, bookId, chapter: parseChapterNumber(activeTab?.relPath ?? null) })
  
  const [localContent, setLocalContent] = useState('')
  const [externalConflict, setExternalConflict] = useState(false)
  
  const presets = useEditorPresets()

  // Sync with filesystem content
  useEffect(() => {
    if (relPathForFs) {
      const fingerprint = selfWrittenFingerprints.get(relPathForFs)
      if (fingerprint === content) {
        return
      }
    }
    setLocalContent(content || '')
    setExternalConflict(false)
  }, [content, relPathForFs])

  // Monitor external filesystem changes to show conflict banner
  useEffect(() => {
    if (!bookId || !relPathForFs) return
    const off = window.muses.events.onBookFilesChanged((payload) => {
      if (payload.bookId !== bookId) return
      const intersects = payload.paths.length === 0 || payload.paths.includes(relPathForFs)
      if (!intersects) return
      
      const fingerprint = selfWrittenFingerprints.get(relPathForFs)
      const isDirty = localContent !== content
      if (isDirty && fingerprint !== content) {
        setExternalConflict(true)
      }
    })
    return () => off?.()
  }, [bookId, relPathForFs, localContent, content])

  const { locked } = useChapterLock({
    bookId,
    relPath: activeTab?.relPath ?? null,
    onReload: () => {
      setExternalConflict(false)
    },
  })

  const togglePrompt = (): void => {
    if (!promptOpen && hostRef.current) {
      setPaneRect(hostRef.current.getBoundingClientRect())
    }
    setPromptOpen((o) => !o)
  }

  useEffect(() => {
    if (!activeSelection.selRect && !promptOpen) return
    const clear = (): void => {
      window.getSelection()?.removeAllRanges()
      setEditorSelection(null)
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
        target.closest('.chip-menu') ||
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
  }, [activeSelection.selRect, promptOpen])

  const handleSendPrompt = async (params: {
    promptId: string
    instruction: string
    attach: string[]
    modelOverride?: string
  }) => {
    const activePreset = presets.find((p) => p.id === params.promptId)
    const isRewrite = editorPromptDispatch(activePreset) === 'rewrite'

    if (isRewrite) {
      if (editorApiRef.current && activeTab && bookId) {
        const sel = editorApiRef.current.getSelection()
        const chapterNum = parseChapterNumber(activeTab.relPath)
        if (sel && chapterNum !== null) {
          const startParams = {
            bookId,
            chapter: chapterNum,
            promptId: params.promptId,
            selection: sel.text,
            range: { from: sel.from, to: sel.to },
            ...(params.instruction ? { instruction: params.instruction } : {}),
            ...(params.attach ? { attach: params.attach } : {}),
            ...(params.modelOverride ? { modelOverride: params.modelOverride } : {}),
          }
          void rewrite.start(startParams)
        }
      }
    } else {
      if (activeTab && bookId) {
        const chapterNum = parseChapterNumber(activeTab.relPath)
        if (chapterNum !== null) {
          const sel = editorApiRef.current ? editorApiRef.current.getSelection() : null
          const selectionText = sel ? sel.text : ''
          const rangeVal = sel ? { from: sel.from, to: sel.to } : undefined
          
          try {
            const assembleParams = {
              bookId,
              promptId: params.promptId,
              chapter: chapterNum,
              selection: selectionText,
              ...(rangeVal ? { range: rangeVal } : {}),
              ...(params.instruction ? { instruction: params.instruction } : {}),
            }
            const assembled = await window.muses.editorPrompt.assemble(assembleParams)
            
            const event = new CustomEvent('add-editor-attachment', {
              detail: {
                selection: selectionText,
                context: assembled.user,
                bookId,
                chapter: chapterNum,
                range: rangeVal,
                promptLabel: activePreset?.label || params.promptId,
              }
            })
            window.dispatchEvent(event)
          } catch (err) {
            console.error('Failed to assemble prompt context:', err)
          }
        }
      }
    }
  }

  const isDirty = localContent !== content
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

      {/* Safety and conflict banners */}
      {locked && (
        <div style={{ padding: '6px 12px', background: 'var(--brand-soft)', borderBottom: '1px solid var(--brand-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px', color: 'var(--brand)', fontWeight: 500 }}>
          <span>正在生成当前章节，编辑功能已锁...</span>
        </div>
      )}

      {externalConflict && (
        <div style={{ padding: '8px 12px', background: 'rgba(240, 192, 64, 0.15)', borderBottom: '1px solid rgba(240, 192, 64, 0.3)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px', color: 'var(--text-1)' }}>
          <span>本文件已被外部程序修改:</span>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              onClick={() => {
                setLocalContent(content || '')
                setExternalConflict(false)
              }}
              style={{ background: 'transparent', border: '1px solid var(--border-default)', borderRadius: '4px', padding: '2px 8px', fontSize: '11px', cursor: 'pointer', color: 'inherit' }}
            >
              重载(丢弃我的)
            </button>
            <button
              onClick={async () => {
                await write.save(localContent)
                setExternalConflict(false)
              }}
              style={{ background: 'var(--brand)', color: 'white', border: 'none', borderRadius: '4px', padding: '2px 8px', fontSize: '11px', cursor: 'pointer' }}
            >
              保留我的
            </button>
          </div>
        </div>
      )}

      {activeTab && (
        <div className="rs-editor-meta">
          <span className="rs-editor-meta-title">{activeTab.title}</span>
          {!loading && (
            <>
              <span className="rs-editor-meta-dot">·</span>
              <span>{localContent.length.toLocaleString()} 字</span>
              
              {isChapterFile && (
                <>
                  <span className="rs-editor-meta-dot">·</span>
                  {write.saving ? (
                    <span style={{ color: 'var(--text-3)' }}>保存中...</span>
                  ) : isDirty ? (
                    <span style={{ color: 'var(--brand)' }}>● 未保存</span>
                  ) : (
                    <span style={{ color: 'var(--text-4)' }}>已保存</span>
                  )}
                </>
              )}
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
          {isChapterFile ? (
            <CodeEditor
              value={localContent}
              onChange={(next) => {
                setLocalContent(next)
                write.scheduleAutosave(next)
              }}
              readOnly={locked || rewrite.state === 'streaming'}
              onReady={(api) => {
                editorApiRef.current = api
              }}
              onSelectionChange={(sel) => setEditorSelection(sel)}
              onSave={() => write.save(localContent)}
            />
          ) : (
            <MarkdownBody
              relPath={relPathForFs ?? ''}
              content={content}
              truncated={truncated}
            />
          )}
        </div>
      )}
      <EditorSelectionOverlay
        selection={activeSelection}
        promptOpen={promptOpen}
        onPrompt={togglePrompt}
        onFormat={(action) => {
          if (!editorApiRef.current) return
          if (action === 'B') editorApiRef.current.wrapSelection('**', '**')
          if (action === 'I') editorApiRef.current.wrapSelection('*', '*')
          if (action === 'U') editorApiRef.current.wrapSelection('<u>', '</u>')
          if (action === 'S') editorApiRef.current.wrapSelection('~~', '~~')
        }}
        sending={rewrite.state === 'streaming'}
        onStop={rewrite.stop}
      />
      {promptOpen && activeSelection.selRect && (
        <EditorPromptPanel
          selectedText={activeSelection.selText}
          anchorRect={activeSelection.selRect}
          paneRect={paneRect}
          onSend={handleSendPrompt}
          sending={rewrite.state === 'streaming'}
          chapterLocked={locked}
          onClose={() => {
            setPromptOpen(false)
            setEditorSelection(null)
            window.getSelection()?.removeAllRanges()
          }}
        />
      )}
      {(rewrite.state === 'done' || rewrite.state === 'error') && (
        <EditorRewriteOverlay
          rect={editorSelection?.rect || null}
          onAccept={rewrite.accept}
          onReject={rewrite.reject}
          onRetry={async () => {
            const p = rewrite.retry()
            if (p) {
              await rewrite.start(p)
            }
          }}
        />
      )}
    </div>
  )
}

function useSelectionTracker(
  bodyRef: React.RefObject<HTMLElement | null>,
  promptOpen: boolean,
): SelectionState {
  const [state, setState] = useState<SelectionState>(EMPTY)

  useEffect(() => {
    const onUp = (): void => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        if (promptOpen) return
        setState(EMPTY)
        return
      }
      const range = sel.getRangeAt(0)
      const node: Node = range.commonAncestorContainer
      const el: HTMLElement | null =
        node.nodeType === 1 ? (node as HTMLElement) : node.parentElement
      if (!el || !bodyRef.current || !bodyRef.current.contains(el)) {
        if (promptOpen) return
        setState(EMPTY)
        return
      }
      const rect = range.getBoundingClientRect()
      const rects: SelectionRect[] = []
      for (const r of Array.from(range.getClientRects())) {
        if (r.width > 0 && r.height > 0)
          rects.push({ top: r.top, left: r.left, width: r.width, height: r.height })
      }
      setState({
        selRect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
        selText: sel.toString(),
        selRects: rects,
      })
    }
    document.addEventListener('mouseup', onUp)
    document.addEventListener('selectionchange', onUp)
    return () => {
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('selectionchange', onUp)
    }
  }, [bodyRef, promptOpen])

  return state
}
