import { useRef, useState, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import type { AuditIssue } from '@muses/writing-contracts'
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
import { EditorRewriteOverlay, type RewritePhase } from './EditorRewriteOverlay'
import { IconSave, IconUndo, IconRedo } from '../icons'
import { useEditorTabsContext } from '../../hooks/use-editor-tabs'
import { useFileContent } from '../../hooks/use-files'
import { useFileWrite } from '../../hooks/use-file-write'
import { reconcileEditorContent } from './reconcile-editor-content'
import { useChapterLock, parseChapterNumber } from '../../hooks/use-chapter-lock'
import { useEditorRewrite } from '../../hooks/use-editor-rewrite'
import { useChapterAudit } from '../../hooks/use-chapter-audit'
import { AuditEyeMenu } from './AuditEyeMenu'
import { AuditCommentCard } from './AuditCommentCard'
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

function editorPromptDispatch(prompt: Prompt | undefined): 'rewrite' | 'compose' {
  // Explicit dispatch frontmatter wins; otherwise infer from id/label/desc.
  if (prompt?.dispatch === 'compose' || prompt?.dispatch === 'rewrite') {
    return prompt.dispatch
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
  const chapterNum = parseChapterNumber(activeTab?.relPath ?? null)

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
            // Toolbar anchors on CM6's coordsAtPos rect (reliable), but the
            // persistent highlight uses the native per-line client rects so a
            // multi-line selection hugs each line instead of one start-aligned box.
            selRect: editorSelection.rect,
            selText: editorSelection.text,
            selRects: nativeSelection.selRects,
          }
        : EMPTY)
    : nativeSelection

  // Hooks for edit mode
  const write = useFileWrite(bookId, relPathForFs)
  const rewrite = useEditorRewrite({ editorApi: editorApiRef.current, bookId, chapter: parseChapterNumber(activeTab?.relPath ?? null) })
  
  const [localContent, setLocalContent] = useState('')
  const [externalConflict, setExternalConflict] = useState(false)
  // Effective model name for the in-flight rewrite, shown in the responding bar.
  const [rewriteModel, setRewriteModel] = useState<string | undefined>(undefined)
  // Undo/redo availability mirrored from the CodeMirror history, for the toolbar.
  const [editorHistory, setEditorHistory] = useState({ canUndo: false, canRedo: false })
  const [auditOpen, setAuditOpen] = useState(false)
  const [auditConsoleTab, setAuditConsoleTab] = useState<'placed' | 'unplaced'>('placed')
  const [visibleSeverities, setVisibleSeverities] = useState({
    block: true,
    warn: true,
    info: true,
  })
  const audit = useChapterAudit(
    isChapterFile ? bookId : null,
    chapterNum,
    localContent,
    visibleSeverities,
  )

  const auditConsolePlaced = useMemo(
    () =>
      audit.anchored.flatMap(({ line, issues }) =>
        issues.map((issue) => ({
          issueId: issue.id,
          severity: issue.severity,
          dimension: issue.dimension,
          snippet: (issue.evidence ?? issue.description).slice(0, 32),
          line,
        })),
      ),
    [audit.anchored],
  )

  const handleAuditLocate = useCallback((line: number) => {
    editorApiRef.current?.locateLine(line)
  }, [])

  // ── Embedded comment cards (portaled into CM block-widget containers) ───────
  const [auditEmbedEls, setAuditEmbedEls] = useState<{ issueId: string; el: HTMLElement }[]>([])
  const embedIssueById = useMemo(() => {
    const map = new Map<string, AuditIssue>()
    for (const { issues } of audit.anchored) for (const issue of issues) map.set(issue.id, issue)
    return map
  }, [audit.anchored])

  const handleAuditResolve = useCallback(
    async (issueId: string) => {
      if (!bookId || chapterNum == null) return
      audit.markResolved(issueId) // optimistic
      try {
        const res = await window.muses.audit.resolveIssue({
          bookId,
          chapter: chapterNum,
          issueId,
          resolved: true,
        })
        audit.syncResolvedIds(res.resolvedIds)
      } catch {
        audit.unmarkResolved(issueId) // rollback
      }
    },
    [audit, bookId, chapterNum],
  )

  // Drive the block-widget containers from the anchored set while comment view
  // is on; clear them when it's off / not a chapter file.
  useEffect(() => {
    const api = editorApiRef.current
    if (!api?.setAuditEmbeds) return
    if (!isChapterFile || !auditOpen) {
      api.setAuditEmbeds([])
      return
    }
    api.setAuditEmbeds(
      audit.anchored.flatMap(({ line, issues }) =>
        issues.map((issue) => ({ line, issueId: issue.id })),
      ),
    )
  }, [auditOpen, audit.anchored, isChapterFile])

  // Merge base + latest-buffer mirror for content reconciliation (see the
  // reconcile effect below). Refs so the effect runs only on disk/file change,
  // not on every keystroke, while still reading the current buffer.
  const baseRef = useRef<string | null>(null)
  const loadedPathRef = useRef<string | null>(null)
  const localContentRef = useRef(localContent)
  localContentRef.current = localContent
  
  const presets = useEditorPresets()

  // ── Rewrite overlay anchoring (chapter editor) ────────────────────────────
  // Anchor the streaming/review toolbar to the bound region's START via CM6
  // coordinates — never the live selection — and re-resolve on scroll/geometry
  // change. This is what stops the toolbar jittering as text streams in and
  // stops it following an unrelated selection after completion.
  const [geomTick, setGeomTick] = useState(0)
  const [regionRect, setRegionRect] = useState<SelectionRect | null>(null)
  const regionFrom = rewrite.region?.from ?? null
  const regionTo = rewrite.region?.to ?? null
  useEffect(() => {
    const api = editorApiRef.current
    if (!isChapterFile || regionFrom == null || !api?.coordsAtPos) {
      setRegionRect(null)
      return
    }
    const start = api.coordsAtPos(regionFrom)
    const end = regionTo == null ? null : api.coordsAtPos(regionTo)
    if (!start) {
      setRegionRect(null)
      return
    }
    setRegionRect({
      ...start,
      width: end && Math.abs(end.top - start.top) < 2 ? Math.max(0, end.left - start.left) : 0,
    })
  }, [regionFrom, regionTo, geomTick, isChapterFile])

  // Single owner of the in-editor highlight decoration: the live rewrite region
  // while a rewrite is active, otherwise the parked selection while the prompt
  // panel is open (so the highlight survives focus moving into the textarea).
  useEffect(() => {
    const api = editorApiRef.current
    if (!api?.setActiveRegion) return
    if (rewrite.state === 'streaming' && rewrite.region && rewrite.region.to > rewrite.region.from) {
      api.setActiveRegion(
        rewrite.region.from,
        rewrite.region.to,
        rewrite.revealStarted ? 'revealing' : 'covering',
      )
    } else if (promptOpen && editorSelection && editorSelection.to > editorSelection.from) {
      api.setActiveRegion(editorSelection.from, editorSelection.to, 'selection')
    } else {
      api.setActiveRegion(-1, -1)
    }
  }, [rewrite.state, rewrite.region, rewrite.revealStarted, promptOpen, editorSelection])

  // Reconcile the editor buffer with disk on every content/file change. This
  // single effect replaces the old split (a sync effect that early-returned on a
  // global fingerprint + a separate conflict listener reading a stale `content`
  // closure) — that pair left the editor empty on remount and flagged our own
  // autosave as an external edit. useFileContent already re-reads `content` on
  // the watcher event, so reacting to `content` covers both echo and external
  // changes without a second subscription.
  useEffect(() => {
    // Fresh mount or file switch: drop the stale base so the new file always
    // loads (never suppressed by a prior file's / mount's write).
    if (loadedPathRef.current !== relPathForFs) {
      loadedPathRef.current = relPathForFs
      baseRef.current = null
    }
    const result = reconcileEditorContent({
      base: baseRef.current,
      local: localContentRef.current,
      incoming: content,
      lastWritten: write.lastWrittenRef.current,
    })
    if (result.action === 'load') {
      baseRef.current = result.nextBase
      setLocalContent(content || '')
      setExternalConflict(false)
    } else if (result.action === 'keep') {
      baseRef.current = result.nextBase
      setExternalConflict(false)
    } else {
      setExternalConflict(true)
    }
  }, [content, relPathForFs, write.lastWrittenRef])

  const { locked } = useChapterLock({
    bookId,
    relPath: activeTab?.relPath ?? null,
    onReload: () => {
      setExternalConflict(false)
    },
  })

  const togglePrompt = (): void => {
    const nextOpen = !promptOpen
    if (nextOpen && hostRef.current) {
      setPaneRect(hostRef.current.getBoundingClientRect())
    }
    if (!nextOpen) {
      editorApiRef.current?.focus()
    }
    setPromptOpen(nextOpen)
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

  // Dismiss the rewrite overlay via Esc / click-outside (the toolbar's own
  // buttons stay authoritative). Without this an error toolbar could only be
  // closed via its small 关闭 button — and if its anchor scrolled off-screen,
  // not at all. Phase-aware so a stray click never destroys in-flight work:
  //   streaming → only Esc (= stop); a click elsewhere is ignored
  //   done      → click-away keeps the rewrite (accept); Esc discards (reject)
  //   error     → Esc or click-away both dismiss (reject; nothing to keep)
  useEffect(() => {
    if (rewrite.state === 'idle') return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (rewrite.state === 'streaming') rewrite.stop()
      else rewrite.reject()
    }
    const onDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null
      if (target?.closest('.rx-toolbar')) return
      if (rewrite.state === 'streaming') return
      if (rewrite.state === 'done') rewrite.accept()
      else rewrite.reject()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [rewrite.state, rewrite.stop, rewrite.reject, rewrite.accept])

  // Division-scoped Ctrl/Cmd+S. CodeEditor binds Mod-s too, but only fires while
  // the editor surface itself is focused; this catches the save anywhere in the
  // editor pane (prompt panel, toolbar, etc.) and stops the browser save dialog.
  // Skips when CodeEditor already handled it (defaultPrevented) to avoid a double
  // write.
  const saveChapterRef = useRef<() => void>(() => {})
  saveChapterRef.current = () => {
    if (!isChapterFile || locked) return
    void write.save(localContent)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.key === 's' || e.key === 'S') || !(e.metaKey || e.ctrlKey)) return
      if (e.defaultPrevented) return
      e.preventDefault()
      saveChapterRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const handleSendPrompt = async (params: {
    promptId: string
    instruction: string
    attach: string[]
    modelOverride?: string
    modelLabel?: string
  }) => {
    const activePreset = presets.find((p) => p.id === params.promptId)
    const isRewrite = editorPromptDispatch(activePreset) === 'rewrite'

    if (isRewrite) {
      if (editorApiRef.current && activeTab && bookId) {
        const sel = editorApiRef.current.getSelection()
        const chapterNum = parseChapterNumber(activeTab.relPath)
        if (sel && chapterNum !== null) {
          setRewriteModel(params.modelLabel)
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
                baseRef.current = content
                setLocalContent(content || '')
                setExternalConflict(false)
              }}
              style={{ background: 'transparent', border: '1px solid var(--border-default)', borderRadius: '4px', padding: '2px 8px', fontSize: '11px', cursor: 'pointer', color: 'inherit' }}
            >
              重载(丢弃我的)
            </button>
            <button
              onClick={async () => {
                baseRef.current = localContent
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
          {!loading && (
            <>
              <span className="rs-editor-meta-dot">·</span>
              <span>{localContent.length.toLocaleString()} 字</span>
            </>
          )}
          {error && (
            <>
              <span className="rs-editor-meta-dot">·</span>
              <span className="rs-editor-meta-error">{error.message}</span>
            </>
          )}
          {isChapterFile && !loading && (
            <>
              <span style={{ flex: 1 }} />
              <span className="rs-editor-toolbtns">
                <AuditEyeMenu
                  unresolvedCount={audit.unresolvedCount}
                  hasReport={audit.hasReport}
                  auditOpen={auditOpen}
                  onToggle={() => setAuditOpen((v) => !v)}
                  visibleSeverities={visibleSeverities}
                  onToggleSeverity={(s) =>
                    setVisibleSeverities((prev) => ({ ...prev, [s]: !prev[s] }))
                  }
                  activeTab={auditConsoleTab}
                  onTab={setAuditConsoleTab}
                  placed={auditConsolePlaced}
                  unplacedIssues={audit.unplaced}
                  onLocate={handleAuditLocate}
                  onResolveUnplaced={handleAuditResolve}
                  isStale={isDirty}
                />
                <button
                  type="button"
                  className="rs-editor-toolbtn"
                  onClick={() => editorApiRef.current?.undo()}
                  disabled={!editorHistory.canUndo || locked}
                  title="撤销 (Ctrl+Z)"
                  aria-label="撤销"
                >
                  <IconUndo size={13} />
                </button>
                <button
                  type="button"
                  className="rs-editor-toolbtn"
                  onClick={() => editorApiRef.current?.redo()}
                  disabled={!editorHistory.canRedo || locked}
                  title="重做 (Ctrl+Shift+Z)"
                  aria-label="重做"
                >
                  <IconRedo size={13} />
                </button>
                <button
                  type="button"
                  className={`rs-editor-save-btn${isDirty && !write.saving && !locked ? ' rs-editor-save-btn--dirty' : ''}`}
                  onClick={() => { void write.save(localContent) }}
                  disabled={!isDirty || write.saving || locked}
                  title={
                    locked
                      ? '编辑锁定，暂不可保存'
                      : write.saving
                        ? '保存中…'
                        : isDirty
                          ? '未保存 · 点击保存 (Ctrl+S)'
                          : '已保存 (Ctrl+S)'
                  }
                  aria-label="保存"
                >
                  {write.saving ? <span className="rs-editor-save-spin" aria-hidden /> : <IconSave size={13} />}
                </button>
              </span>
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
              docId={relPathForFs ?? undefined}
              onReady={(api) => {
                editorApiRef.current = api
              }}
              onSelectionChange={(sel) => setEditorSelection(sel)}
              onHistoryChange={setEditorHistory}
              onSave={() => write.save(localContent)}
              onGeometryChange={() => setGeomTick((t) => t + 1)}
              onAuditEmbedsRendered={setAuditEmbedEls}
            />
          ) : (
            <MarkdownBody
              relPath={relPathForFs ?? ''}
              content={content}
              truncated={truncated}
            />
          )}
          {auditEmbedEls.map(({ issueId, el }) => {
            const issue = embedIssueById.get(issueId)
            return issue
              ? createPortal(
                  <AuditCommentCard
                    issue={issue}
                    placement="embed"
                    isStale={isDirty}
                    onResolve={() => handleAuditResolve(issueId)}
                  />,
                  el,
                  issueId,
                )
              : null
          })}
        </div>
      )}
      {rewrite.state === 'idle' && (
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
          paintHighlight={!isChapterFile}
        />
      )}
      {promptOpen && activeSelection.selRect && rewrite.state === 'idle' && (
        <EditorPromptPanel
          selectedText={activeSelection.selText}
          anchorRect={activeSelection.selRect}
          paneRect={paneRect}
          onSend={handleSendPrompt}
          sending={false}
          chapterLocked={locked}
          onClose={() => {
            setPromptOpen(false)
            setEditorSelection(null)
            window.getSelection()?.removeAllRanges()
          }}
        />
      )}
      {rewrite.state !== 'idle' && (
        <EditorRewriteOverlay
          rect={regionRect}
          phase={rewrite.state as RewritePhase}
          error={rewrite.error}
          model={rewriteModel}
          charCount={rewrite.region ? Math.max(0, rewrite.region.to - rewrite.region.from) : 0}
          view={rewrite.view}
          onToggleView={rewrite.toggleView}
          onStop={rewrite.stop}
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
