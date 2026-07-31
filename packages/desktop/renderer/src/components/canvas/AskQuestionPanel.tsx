import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import type {
  AskQuestionResponse,
  AskQuestionSegment,
  FoundationAnchorKey,
  FoundationInterviewV1,
  ModelOverrideKey,
} from '../../../../shared/session'
import type { IpcRequest } from '../../../../shared/ipc-contract'
import { useProviders } from '../../hooks/use-providers'
import { flattenEnabledModels } from '../../utils/model-selection'
import {
  IconCheck,
  IconChevronRight,
  IconEdit,
  IconPin,
  IconSparkle,
  IconX,
} from '../icons'
import './AskQuestionPanel.css'

const FEEDBACK_TAGS = [
  '太常规',
  '太跳脱',
  '不够长线',
  '代价不足',
  '与已有设定冲突',
] as const

export interface AskQuestionPanelProps {
  messageId: string
  segment: AskQuestionSegment
  interview?: FoundationInterviewV1
  sending: boolean
  error: string | null
  onAnswer: (response: AskQuestionResponse) => Promise<void>
  onCommand: (command: IpcRequest['foundation:command']['command']) => Promise<void>
}

export interface FoundationBriefPanelProps {
  interview: FoundationInterviewV1
  sending: boolean
  error: string | null
  onCommand: (command: IpcRequest['foundation:command']['command']) => Promise<void>
}

function metric(value: number | undefined, reported: number, calls: number): string {
  if (value === undefined) return `未报告（${reported}/${calls} 次有指标）`
  return `${value.toLocaleString()}（${reported}/${calls} 次有指标）`
}

function FoundationUsage({ interview }: { interview: FoundationInterviewV1 }) {
  const usage = interview.usage
  return (
    <>
      <div className="ask-cost-grid" aria-label="访谈累计用量">
        <span>调用 {usage.calls}</span>
        <span>Prompt {usage.promptTokens.toLocaleString()}</span>
        <span>Output {usage.completionTokens.toLocaleString()}</span>
        <span>缓存读取 {metric(usage.cacheReadTokens, usage.cacheReadReportedCalls, usage.calls)}</span>
        <span>缓存写入 {metric(usage.cacheWriteTokens, usage.cacheWriteReportedCalls, usage.calls)}</span>
        <span>
          费用 {usage.costUsd === undefined ? '未报告' : `$${usage.costUsd.toFixed(4)}`}
          {`（${usage.costReportedCalls}/${usage.calls} 次有指标）`}
        </span>
      </div>
      {(interview.usageLineages ?? []).length > 1 && (
        <details className="ask-lineages">
          <summary>按缓存 lineage 查看</summary>
          {(interview.usageLineages ?? []).map((lineage) => (
            <div key={lineage.id}>
              <strong>{lineage.providerId} / {lineage.modelSlug}</strong>
              <span>{lineage.usage.calls} 次 · {lineage.usage.promptTokens} prompt · {lineage.usage.completionTokens} output</span>
            </div>
          ))}
        </details>
      )}
    </>
  )
}

export function AskQuestionPanel({
  messageId,
  segment,
  interview,
  sending,
  error,
  onAnswer,
  onCommand,
}: AskQuestionPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [alternativeMode, setAlternativeMode] = useState<'write' | 'reroll'>('write')
  const [feedbackTags, setFeedbackTags] = useState<string[]>([])
  const [feedbackNote, setFeedbackNote] = useState('')
  const { profiles } = useProviders()
  const models = useMemo(() => flattenEnabledModels(profiles), [profiles])

  useEffect(() => {
    setSelectedId(null)
    setNote('')
    setAlternativeMode('write')
    setFeedbackTags([])
    setFeedbackNote('')
  }, [segment.questionId, segment.revision])

  const selected = segment.options.find((option) => option.id === selectedId)
  const locked = new Set(segment.lockedOptionIds ?? [])
  const progressCurrent = segment.progress?.current
    ?? (interview
      ? Object.values(interview.anchors).filter((anchor) =>
          anchor.status === 'answered' || anchor.status === 'custom' || anchor.status === 'na')
        .length + 1
      : 1)
  const progressTotal = segment.progress?.total ?? (interview ? 8 : 1)
  const canConfirm = Boolean(selected || (!selected && note.trim() && segment.allowFreeform))
  const lockedCount = locked.size
  const rerollReplaceCount = segment.options.length - lockedCount
  const anchorLabel = interview && segment.anchorKey
    ? interview.anchors[segment.anchorKey].label
    : 'Ask Question'
  const writeContext = selected
    ? `将作为「${selected.label}」的补充理由提交`
    : '将作为你的答案随「确认并继续」提交'
  const rerollContext = `${rerollReplaceCount} / ${segment.options.length} 将被替换 · 旧候选保留到新结果就绪`

  const switchAlternativeByKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    current: 'write' | 'reroll',
  ) => {
    if (!interview || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    event.preventDefault()
    const next = current === 'write' ? 'reroll' : 'write'
    setAlternativeMode(next)
    const tabs = event.currentTarget.parentElement
    tabs?.querySelector<HTMLButtonElement>(`[data-alternative="${next}"]`)?.focus()
  }

  const confirm = async () => {
    if (selected) {
      await onAnswer({
        kind: 'option',
        optionId: selected.id,
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      return
    }
    if (note.trim()) await onAnswer({ kind: 'freeform', text: note.trim() })
  }

  const reroll = async () => {
    if (!interview) return
    await onCommand({
      kind: 'reroll',
      messageId,
      questionId: segment.questionId,
      revision: segment.revision,
      tags: feedbackTags,
      ...(feedbackNote.trim() ? { note: feedbackNote.trim() } : {}),
    })
  }

  const close = async () => {
    if (interview) await onCommand({ kind: 'pause' })
    else await onAnswer({ kind: 'cancelled' })
  }

  const restart = async () => {
    if (!interview) return
    if (!window.confirm('将清空本轮选择，并以当前 Scratch 材料建立新的来源快照和缓存 lineage。继续吗？')) return
    await onCommand({ kind: 'restart', confirmed: true })
  }

  const switchModel = async (key: ModelOverrideKey) => {
    if (!interview || key === `${interview.model.providerId}::${interview.model.modelSlug}`) return
    if (!window.confirm('切换模型会创建新的缓存 lineage；已有答案和累计统计会保留。继续吗？')) return
    await onCommand({
      kind: 'switch-model',
      modelOverride: key,
      ...(interview.model.reasoningLevel
        ? { reasoningLevel: interview.model.reasoningLevel }
        : {}),
      confirmed: true,
    })
  }

  return (
    <section className="ask-panel ask-interview-panel" aria-label="Ask Question">
      <header className="ask-panel-header">
        <span className="ask-panel-kicker">
          {interview ? 'Foundation Interview' : 'Ask Question'}
        </span>
        <div className="ask-panel-anchor">
          <strong>{anchorLabel}</strong>
          <span
            className="ask-progress"
            aria-label={`问题进度 ${progressCurrent} / ${progressTotal}`}
          >
            <span className="ask-progress-ticks" aria-hidden="true">
              {Array.from({ length: progressTotal }, (_, index) => (
                <i
                  key={index}
                  className={index < progressCurrent ? 'is-done' : undefined}
                />
              ))}
            </span>
            <span className="ask-progress-count">
              {String(progressCurrent).padStart(2, '0')} / {String(progressTotal).padStart(2, '0')}
            </span>
          </span>
        </div>
        <div className="ask-header-actions">
          {interview && (
            <select
              className="ask-model-select"
              aria-label="访谈模型"
              value={`${interview.model.providerId}::${interview.model.modelSlug}`}
              disabled={sending}
              onChange={(event) => void switchModel(event.target.value as ModelOverrideKey)}
            >
              {models.map((model) => (
                <option key={model.key} value={model.key}>
                  {model.model.name}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="ask-icon-btn" aria-label="关闭并暂停" onClick={() => void close()}>
            <IconX size={15} />
          </button>
        </div>
      </header>

      <div className="ask-panel-scroll">
        <div className="ask-manuscript">
          <section className="ask-manuscript-section ask-question-intro">
            <div className="ask-manuscript-eyebrow">
              <strong>{String(progressCurrent).padStart(2, '0')}</strong>
              <span>
                {segment.anchorKey
                  ? `Anchor · ${segment.anchorKey.replaceAll('_', ' ')}`
                  : 'Question'}
              </span>
            </div>
            <h2 className="ask-question">{segment.question}</h2>
            <p className="ask-question-hint">
              点选最接近的方向；钉住的条目重抽时保留。
              {interview
                ? ' 都不合适？下面两条路：补充/自定义，或反馈重抽。'
                : ' 都不合适时可直接写自己的答案。'}
            </p>
          </section>

          <section className="ask-manuscript-section">
            <div className="ask-option-grid">
              {segment.options.map((option, index) => {
                const isSelected = option.id === selectedId
                const isLocked = locked.has(option.id)
                return (
                  <article
                    key={option.id}
                    className="ask-option"
                    data-selected={isSelected}
                    data-locked={isLocked}
                  >
                    <button
                      type="button"
                      className="ask-option-pick"
                      aria-pressed={isSelected}
                      onClick={() => setSelectedId(isSelected ? null : option.id)}
                    >
                      <span className="ask-option-index">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <strong className="ask-option-title">{option.label}</strong>
                      <span className="ask-option-mechanism">{option.description}</span>
                      {option.consequence && (
                        <span className="ask-option-tradeoff">
                          <em>权衡 Tradeoff</em>
                          {option.consequence}
                        </span>
                      )}
                      <span className="ask-option-verdict" aria-hidden={!isSelected}>
                        <IconCheck size={10} />
                        已选
                      </span>
                    </button>
                    {interview && (
                      <button
                        type="button"
                        className="ask-pin-btn"
                        aria-label={isLocked ? `取消钉住 ${option.label}` : `钉住 ${option.label}，重抽时保留`}
                        aria-pressed={isLocked}
                        onClick={() => void onCommand({
                          kind: 'toggle-lock',
                          messageId,
                          questionId: segment.questionId,
                          revision: segment.revision,
                          optionId: option.id,
                        })}
                      >
                        <IconPin size={13} />
                      </button>
                    )}
                  </article>
                )
              })}
            </div>
          </section>

          <section className="ask-manuscript-section">
            <div className="ask-alternative-heading">
              {interview ? '都不合适？换一条路 · Alternatives' : '自由回答 · Alternative'}
            </div>
            <div className="ask-alternative-ledger">
              <div
                className={`ask-alternative-tabs${interview ? '' : ' is-single'}`}
                role="tablist"
                aria-label="备选路径"
              >
                <button
                  type="button"
                  id={`ask-write-${segment.questionId}`}
                  className="ask-alternative-tab"
                  role="tab"
                  data-alternative="write"
                  aria-selected={alternativeMode === 'write'}
                  aria-controls={`ask-write-panel-${segment.questionId}`}
                  tabIndex={alternativeMode === 'write' ? 0 : -1}
                  onClick={() => setAlternativeMode('write')}
                  onKeyDown={(event) => switchAlternativeByKey(event, 'write')}
                >
                  <span className="ask-alternative-icon"><IconEdit size={13} /></span>
                  <span className="ask-alternative-copy">
                    <strong>补充 / 自定义</strong>
                    <small>写自己的答案，或说明为什么选它</small>
                  </span>
                  <span className="ask-alternative-state">当前</span>
                </button>
                {interview && (
                  <button
                    type="button"
                    id={`ask-reroll-${segment.questionId}`}
                    className="ask-alternative-tab"
                    role="tab"
                    data-alternative="reroll"
                    aria-selected={alternativeMode === 'reroll'}
                    aria-controls={`ask-reroll-panel-${segment.questionId}`}
                    tabIndex={alternativeMode === 'reroll' ? 0 : -1}
                    onClick={() => setAlternativeMode('reroll')}
                    onKeyDown={(event) => switchAlternativeByKey(event, 'reroll')}
                  >
                    <span className="ask-alternative-icon"><IconSparkle size={13} /></span>
                    <span className="ask-alternative-copy">
                      <strong>反馈重抽</strong>
                      <small>保留钉住项，只替换其余候选</small>
                    </span>
                    <span className="ask-alternative-state">当前</span>
                  </button>
                )}
              </div>

              <div className="ask-alternative-context">
                <span>当前路径</span>
                <strong>{alternativeMode === 'reroll' ? rerollContext : writeContext}</strong>
              </div>

              {alternativeMode === 'write' ? (
                <div
                  id={`ask-write-panel-${segment.questionId}`}
                  className="ask-alternative-body ask-alternative-write"
                  role="tabpanel"
                  aria-labelledby={`ask-write-${segment.questionId}`}
                  tabIndex={0}
                >
                  <textarea
                    value={note}
                    disabled={sending}
                    aria-label={selected ? '补充选择理由' : '自定义答案'}
                    placeholder={selected
                      ? '补充选择理由，或写出希望合并、保留的部分……'
                      : '直接写你的答案，原文会写入决定账本……'}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
              ) : interview ? (
                <div
                  id={`ask-reroll-panel-${segment.questionId}`}
                  className="ask-alternative-body ask-alternative-reroll"
                  role="tabpanel"
                  aria-labelledby={`ask-reroll-${segment.questionId}`}
                  tabIndex={0}
                >
                  {(segment.rerollCount ?? 0) >= 2 && (
                    <div className="ask-cost-warning">
                      <strong>这是本轴第三次重抽前提示</strong>
                      <FoundationUsage interview={interview} />
                    </div>
                  )}
                  <div className="ask-feedback-tags" aria-label="重抽反馈标签">
                    {FEEDBACK_TAGS.map((tag) => {
                      const active = feedbackTags.includes(tag)
                      return (
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setFeedbackTags((current) =>
                            current.includes(tag)
                              ? current.filter((item) => item !== tag)
                              : [...current, tag])}
                        >
                          {tag}
                        </button>
                      )
                    })}
                  </div>
                  <input
                    className="ask-feedback-note"
                    value={feedbackNote}
                    aria-label="自由补充反馈"
                    placeholder="自由补充反馈"
                    onChange={(event) => setFeedbackNote(event.target.value)}
                  />
                  <button
                    type="button"
                    className="ask-reroll-confirm"
                    disabled={sending || rerollReplaceCount === 0}
                    onClick={() => void reroll()}
                  >
                    <IconSparkle size={13} />
                    确认重抽
                  </button>
                </div>
              ) : null}
            </div>
          </section>
          {error && <div className="ask-error">{error}</div>}
        </div>
      </div>

      <footer className="ask-panel-footer">
        <div className="ask-footer-status" aria-live="polite">
          <span>
            {selected ? <>已选 <b>{selected.label}</b></> : '未选择 · 将使用自由作答'}
          </span>
          {interview && <span>钉住 <b>{lockedCount} / {segment.options.length}</b></span>}
        </div>
        <div className="ask-footer-secondary">
          {segment.allowSkip && (
            <button type="button" disabled={sending} onClick={() => void onAnswer({ kind: 'skipped' })}>
              暂时跳过
            </button>
          )}
          {interview && segment.anchorKey && (
            <button
              type="button"
              disabled={sending}
              onClick={() => void onCommand({ kind: 'mark-na', anchorKey: segment.anchorKey as FoundationAnchorKey })}
            >
              标记 N/A
            </button>
          )}
          {interview && (
            <button type="button" disabled={sending} onClick={() => void onCommand({ kind: 'generate-brief' })}>
              强制生成 Brief
            </button>
          )}
          {interview && (
            <button type="button" disabled={sending} onClick={() => void restart()}>
              以当前材料重新开始
            </button>
          )}
        </div>
        <button
          type="button"
          className="ask-confirm-btn"
          disabled={!canConfirm || sending}
          onClick={() => void confirm()}
        >
          {sending ? '处理中…' : '确认并继续'}
          <IconChevronRight size={14} />
        </button>
      </footer>
    </section>
  )
}

export function FoundationBriefPanel({
  interview,
  sending,
  error,
  onCommand,
}: FoundationBriefPanelProps) {
  const brief = interview.briefDraft
  const restart = async () => {
    if (!window.confirm('将清空本轮选择，并以当前 Scratch 材料建立新的来源快照和缓存 lineage。继续吗？')) return
    await onCommand({ kind: 'restart', confirmed: true })
  }
  const anchorRows = brief
    ? brief.anchors.map((anchor) => ({
        key: anchor.key,
        label: anchor.label,
        value: anchor.value,
        reason: anchor.reason,
      }))
    : Object.values(interview.anchors).map((anchor) => ({
        key: anchor.key,
        label: anchor.label,
        value: anchor.option?.label
          ?? anchor.customText
          ?? (anchor.status === 'na' ? 'N/A' : anchor.status),
        reason: anchor.reason,
      }))
  const resolvedCount = Object.values(interview.anchors).filter((anchor) =>
    anchor.status === 'answered' || anchor.status === 'custom' || anchor.status === 'na')
    .length

  return (
    <section className="ask-panel ask-brief-panel" aria-label="Foundation Brief">
      <header className="ask-panel-header">
        <span className="ask-panel-kicker">Foundation Brief</span>
        <div className="ask-panel-anchor">
          <strong>立项摘要</strong>
          <span className="ask-verdict-chip">{brief ? '待确认' : '可立项'}</span>
        </div>
        <div className="ask-header-actions">
          <button
            type="button"
            className="ask-icon-btn"
            aria-label="关闭并保留"
            onClick={() => void onCommand({ kind: 'pause' })}
          >
            <IconX size={15} />
          </button>
        </div>
      </header>
      <div className="ask-panel-scroll">
        <div className="ask-manuscript ask-brief-manuscript">
          <section className="ask-manuscript-section">
            <div className="ask-manuscript-eyebrow">
              <strong>Σ</strong>
              <span>Synthesis · 闭环判定</span>
            </div>
            <h2 className="ask-brief-headline">
              {brief ? '锚点已经收束为立项摘要' : '锚点已经足以收束为立项摘要'}
            </h2>
            <p className="ask-brief-copy">
              {brief?.sourceSummary ?? interview.readinessRationale}
            </p>
            {brief && (
              <div className="ask-brief-narrative">
                <span>连贯立项摘要</span>
                <p>{brief.narrativeSummary}</p>
              </div>
            )}
          </section>

          <section className="ask-manuscript-section">
            <div className="ask-brief-ledger">
              <div className="ask-brief-ledger-head">
                <span>锚点闭环 · Anchor Ledger</span>
                <span>{resolvedCount} / 8 已定 · 点回改可返回重问</span>
              </div>
              <div className="ask-brief-anchors">
                {anchorRows.map((anchor, index) => (
                  <article key={anchor.key} className="ask-brief-anchor">
                    <span className="ask-brief-anchor-num">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="ask-brief-anchor-copy">
                      <em>{anchor.label}</em>
                      <strong>{anchor.value}</strong>
                      {anchor.reason && <small>{anchor.reason}</small>}
                    </span>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void onCommand({ kind: 'revise-anchor', anchorKey: anchor.key })}
                    >
                      回改
                    </button>
                  </article>
                ))}
              </div>
            </div>
            {brief && brief.unresolved.length > 0 && (
              <p className="ask-unresolved">
                未决项：{brief.unresolved.map((key) => interview.anchors[key].label).join('、')}
              </p>
            )}
          </section>

          <section className="ask-manuscript-section ask-brief-usage">
            <div className="ask-alternative-heading">访谈用量 · Interview Usage</div>
            <FoundationUsage interview={interview} />
          </section>
          {error && <div className="ask-error">{error}</div>}
        </div>
      </div>
      <footer className="ask-panel-footer">
        <div className="ask-footer-status">
          <span>
            {brief ? <>摘要 <b>待确认</b></> : <>闭环 <b>可生成</b></>}
          </span>
          <span>锚点 <b>{resolvedCount} / 8</b></span>
        </div>
        <div className="ask-footer-secondary">
          {!brief && (
            <button type="button" disabled={sending} onClick={() => void onCommand({ kind: 'resume' })}>
              继续追问
            </button>
          )}
          <button type="button" disabled={sending} onClick={() => void restart()}>
            以当前材料重新开始
          </button>
        </div>
        {brief ? (
          <button
            type="button"
            className="ask-confirm-btn ask-brief-action"
            disabled={sending}
            aria-busy={sending}
            onClick={() => void onCommand({ kind: 'confirm-brief' })}
          >
            <span className="ask-brief-action-mark" aria-hidden="true">
              <IconCheck size={13} />
            </span>
            <span>{sending ? '确认中…' : '确认 Foundation Brief'}</span>
            <IconChevronRight className="ask-brief-action-arrow" size={13} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="ask-confirm-btn ask-brief-action"
            disabled={sending}
            aria-busy={sending}
            onClick={() => void onCommand({ kind: 'generate-brief' })}
          >
            <span className="ask-brief-action-mark" aria-hidden="true">
              <IconSparkle size={13} />
            </span>
            <span>{sending ? '生成中…' : '生成 Foundation Brief'}</span>
            <IconChevronRight className="ask-brief-action-arrow" size={13} aria-hidden="true" />
          </button>
        )}
      </footer>
    </section>
  )
}
