import { useState, type KeyboardEvent } from 'react'
import type { FoundationInterviewV1 } from '../../../../shared/session'
import { isFoundationBriefV3 } from '../../../../shared/session'
import type { IpcRequest } from '../../../../shared/ipc-contract'
import {
  IconCheck,
  IconMinus,
  IconShield,
  IconUndo,
} from '../icons'
import {
  FOUNDATION_WEAK_LINK_OPTIONS,
  canDisposeWeakLink,
  makeFoundationLifecycleExpectation,
  readFoundationBriefSynthesisV3,
  sameBriefRef,
  weakLinkDispositionFor,
  weakLinkDispositionLabel,
  weakLinkKindLabel,
  weakLinkPendingIds,
  weakLinkSeverityLabel,
  type FoundationDecisionRef,
  type FoundationWeakLink,
  type FoundationWeakLinkDispositionKind,
} from './foundation-weak-links-shared'
import './FoundationWeakLinksPanel.css'

export interface FoundationWeakLinksPanelProps {
  interview: FoundationInterviewV1
  sending: boolean
  error: string | null
  onCommand: (command: IpcRequest['foundation:command']['command']) => Promise<void>
}

function weakLinkOptionIcon(kind: FoundationWeakLinkDispositionKind) {
  switch (kind) {
    case 'revise':
      return <IconUndo size={13} aria-hidden="true" />
    case 'accept_risk':
      return <IconShield size={13} aria-hidden="true" />
    case 'mark_non_blocking':
      return <IconMinus size={13} aria-hidden="true" />
  }
}

/**
 * Weak-link disposition surface portaled into the Transcript peer tab. It
 * always renders the lifecycle's DISPLAY Brief — the only artifact the gate
 * and disposition commands ever target — so the author acts on the same
 * version Main is gating, regardless of which revision the Brief panel is
 * currently browsing.
 */
export function FoundationWeakLinksPanel({
  interview,
  sending,
  error,
  onCommand,
}: FoundationWeakLinksPanelProps) {
  const lifecycle = interview.briefLifecycle
  const lifecycleView = lifecycle?.view
  const displayArtifact = lifecycleView?.displayBriefRef
    ? lifecycle?.artifacts.find((candidate) => sameBriefRef(candidate.ref, lifecycleView.displayBriefRef))
    : undefined
  const synthesis = readFoundationBriefSynthesisV3(displayArtifact?.brief)
  const typedBrief = displayArtifact && isFoundationBriefV3(displayArtifact.brief)
    ? displayArtifact.brief
    : undefined
  const isGenerating = lifecycle?.operation.kind === 'generating'
  const pendingIds = weakLinkPendingIds(lifecycleView)
  const displayRef = displayArtifact?.ref

  const [weakLinkNotes, setWeakLinkNotes] = useState<Record<string, string>>({})
  const [weakLinkPending, setWeakLinkPending] = useState<{
    weakLinkId: string
    disposition: FoundationWeakLinkDispositionKind
  } | null>(null)
  const [weakLinkErrors, setWeakLinkErrors] = useState<Record<string, string>>({})

  const dispositionFor = (weakLinkId: string) => weakLinkDispositionFor(lifecycle, displayRef, weakLinkId)
  const needsDisposition = (weakLinkId: string) => pendingIds.includes(weakLinkId)
  const pendingCount = synthesis
    ? synthesis.weakLinks.filter((weakLink) => needsDisposition(weakLink.id)).length
    : 0
  const disposedCount = synthesis
    ? synthesis.weakLinks.filter((weakLink) => dispositionFor(weakLink.id)).length
    : 0

  const decisionRefLabel = (ref: FoundationDecisionRef): string => {
    if (ref.kind === 'anchor') {
      const anchor = typedBrief?.anchors.find((candidate) => candidate.key === ref.key)
      return anchor
        ? `${anchor.label} · ${anchor.option?.label ?? anchor.status}`
        : `锚点 · ${ref.key.replaceAll('_', ' ')}`
    }
    const question = typedBrief?.supplementalQuestions?.find((candidate) => candidate.id === ref.id)
    return question
      ? `补充追问 · ${question.option?.label ?? question.status}`
      : `补充追问 · ${ref.id}`
  }

  const moveWeakLinkOptionFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const options = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    )
    if (options.length === 0) return
    event.preventDefault()
    const index = options.indexOf(document.activeElement as HTMLButtonElement)
    let next = index
    if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = options.length - 1
    else if (event.key === 'ArrowRight') next = index < 0 ? 0 : (index + 1) % options.length
    else next = index < 0 ? options.length - 1 : (index - 1 + options.length) % options.length
    options[next]?.focus()
  }

  const disposeWeakLink = async (
    weakLink: FoundationWeakLink,
    disposition: FoundationWeakLinkDispositionKind,
  ) => {
    const expectedBriefRef = displayRef
    if (!expectedBriefRef || weakLinkPending || !canDisposeWeakLink(lifecycle, weakLink.id, isGenerating ?? false)) return
    setWeakLinkPending({ weakLinkId: weakLink.id, disposition })
    setWeakLinkErrors((current) => {
      if (!current[weakLink.id]) return current
      const next = { ...current }
      delete next[weakLink.id]
      return next
    })
    try {
      const note = weakLinkNotes[weakLink.id]?.trim()
      await onCommand({
        kind: 'dispose-weak-link',
        weakLinkId: weakLink.id,
        disposition,
        ...(note ? { note } : {}),
        ...makeFoundationLifecycleExpectation(lifecycle, expectedBriefRef),
      } as unknown as IpcRequest['foundation:command']['command'])
    } catch {
      // The owning session hook also publishes command failures through `error`;
      // mirror the failure next to the card so the author can retry in place.
      setWeakLinkErrors((current) => ({ ...current, [weakLink.id]: '处置保存失败，请重试。' }))
    } finally {
      setWeakLinkPending(null)
    }
  }

  const weakLinks = synthesis?.weakLinks ?? []
  return (
    <div className="wl-panel">
      <div className="wl-panel-head">
        <div className="wl-panel-title">
          <span className="wl-panel-heading">
            {pendingCount > 0 ? `薄弱环节 · ${pendingCount} 项待处置` : '薄弱环节'}
          </span>
          <small>
            {pendingCount > 0
              ? '确认 Foundation Brief 前，请逐项选择处理方式。'
              : disposedCount > 0
                ? '全部处置已保存。'
                : '当前弱链不阻止确认。'}
          </small>
        </div>
        {weakLinks.length > 0 && (
          <span className={`wl-panel-count${pendingCount > 0 ? ' is-pending' : ' is-done'}`}>
            {pendingCount > 0
              ? `待处置 ${pendingCount}`
              : disposedCount > 0
                ? `已处置 ${disposedCount} / ${weakLinks.length}`
                : '不阻塞确认'}
          </span>
        )}
      </div>
      {weakLinks.length === 0 && (
        <p className="wl-panel-empty">当前 Brief 未标注薄弱环节。</p>
      )}
      {weakLinks.map((weakLink) => {
        const isSaving = weakLinkPending?.weakLinkId === weakLink.id
        const savingDisposition = isSaving ? weakLinkPending?.disposition : undefined
        const disposition = dispositionFor(weakLink.id)
        const needs = needsDisposition(weakLink.id)
        const canDispose = canDisposeWeakLink(lifecycle, weakLink.id, isGenerating ?? false)
        const note = weakLinkNotes[weakLink.id] ?? disposition?.note ?? ''
        const controlsDisabled = sending || weakLinkPending !== null || !canDispose
        const kindText = weakLinkKindLabel(weakLink.kind) ?? weakLink.kind
        const actionUnavailableLabel = disposition
          ? '处置已保存；当前 Brief 版本下不可更改。'
          : !needs
            ? '该弱链的生命周期处置已清除；确认网关不再等待此项。'
            : '当前会话尚未提供可执行的 Brief 处置上下文。'
        return (
          <article
            key={weakLink.id}
            className={`wl-card${needs ? ' is-pending' : ''}${disposition ? ' is-disposed' : ''}${isSaving ? ' is-saving' : ''}`}
            data-severity={weakLink.severity.toLowerCase()}
          >
            <header className="wl-card-head">
              <span className="wl-card-badge">{weakLinkSeverityLabel(weakLink.severity)}</span>
              <span className="wl-card-kind" title={weakLink.kind}>{kindText}</span>
              <span
                className={`wl-card-status${disposition ? ' is-done' : needs ? ' is-pending' : ''}`}
              >
                {disposition && <IconCheck size={9} aria-hidden="true" />}
                {disposition
                  ? weakLinkDispositionLabel(disposition.disposition)
                  : needs
                    ? '待你决定'
                    : '不阻塞确认'}
              </span>
            </header>
            <p className="wl-card-statement">{weakLink.statement}</p>
            {weakLink.decisionRefs.length > 0 && (
              <div className="wl-card-refs" aria-label="关联决定">
                {weakLink.decisionRefs.map((ref) => (
                  <span
                    key={`${ref.kind}:${ref.kind === 'anchor' ? ref.key : ref.id}`}
                    className="wl-card-ref"
                  >
                    {decisionRefLabel(ref)}
                  </span>
                ))}
              </div>
            )}
            {weakLink.missingInformation && (
              <p className="wl-card-missing">
                <b>仍缺少的信息</b>
                {weakLink.missingInformation}
              </p>
            )}
            {disposition?.note && (
              <p className="wl-card-note-line" aria-live="polite">
                处置说明：{disposition.note}
              </p>
            )}
            <div className="wl-card-choice">
              <span className={`wl-card-choice-label${needs ? ' is-pending' : ''}`}>
                {disposition
                  ? '已选处置方式'
                  : needs
                    ? (
                      <>
                        请选择处置方式
                        <b className="wl-card-choice-required">必选</b>
                      </>
                    )
                    : '该弱链当前不阻止确认。'}
              </span>
              <div
                className="wl-card-actions"
                role="group"
                aria-label={`处置薄弱环节：${kindText}`}
                onKeyDown={moveWeakLinkOptionFocus}
              >
                {FOUNDATION_WEAK_LINK_OPTIONS.map((option) => {
                  const selected = disposition?.disposition === option.kind
                  const savingThis = savingDisposition === option.kind
                  return (
                    <button
                      key={option.kind}
                      type="button"
                      className={`wl-option${selected ? ' is-selected' : ''}${savingThis ? ' is-saving' : ''}`}
                      aria-label={`${option.label}：${kindText}`}
                      aria-pressed={selected}
                      disabled={controlsDisabled}
                      title={canDispose ? option.title : actionUnavailableLabel}
                      onClick={() => void disposeWeakLink(weakLink, option.kind)}
                    >
                      <span className="wl-option-icon" aria-hidden="true">
                        {savingThis
                          ? <span className="wl-option-spinner" />
                          : weakLinkOptionIcon(option.kind)}
                      </span>
                      <span className="wl-option-copy">
                        <span className="wl-option-label">{option.label}</span>
                        <small>{savingThis ? '保存中…' : option.hint}</small>
                      </span>
                      <span className="wl-option-check" aria-hidden="true">
                        {selected && <IconCheck size={10} />}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
            {weakLinkErrors[weakLink.id] && (
              <p className="wl-card-error" role="alert">
                {weakLinkErrors[weakLink.id]}
              </p>
            )}
            <details className="wl-card-note">
              <summary>{note ? '处置说明' : '添加处置说明（可选）'}</summary>
              <textarea
                aria-label={`为「${kindText}」补充处置说明`}
                value={note}
                disabled={controlsDisabled}
                onChange={(event) => setWeakLinkNotes((current) => ({
                  ...current,
                  [weakLink.id]: event.target.value,
                }))}
              />
            </details>
            {isSaving && <span className="wl-card-saving" role="status">正在保存处置…</span>}
          </article>
        )
      })}
      {error && <div className="wl-panel-error">{error}</div>}
    </div>
  )
}
