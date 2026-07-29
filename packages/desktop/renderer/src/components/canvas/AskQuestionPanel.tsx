import { useEffect, useMemo, useState } from 'react'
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
  IconLock,
  IconRetry,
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
  const [rerollOpen, setRerollOpen] = useState(false)
  const [feedbackTags, setFeedbackTags] = useState<string[]>([])
  const [feedbackNote, setFeedbackNote] = useState('')
  const { profiles } = useProviders()
  const models = useMemo(() => flattenEnabledModels(profiles), [profiles])

  useEffect(() => {
    setSelectedId(null)
    setNote('')
    setRerollOpen(false)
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
    <section className="ask-panel" aria-label="Ask Question">
      <header className="ask-panel-header">
        <div>
          <span className="ask-eyebrow">
            {interview && segment.anchorKey
              ? interview.anchors[segment.anchorKey].label
              : 'Ask Question'}
          </span>
          <strong>{progressCurrent}/{progressTotal}</strong>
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

      <div className="ask-panel-body">
        <h2>{segment.question}</h2>
        <div className="ask-card-grid">
          {segment.options.map((option) => {
            const isSelected = option.id === selectedId
            const isLocked = locked.has(option.id)
            return (
              <article
                key={option.id}
                className={`ask-card${isSelected ? ' is-selected' : ''}${isLocked ? ' is-locked' : ''}`}
              >
                <button
                  type="button"
                  className="ask-card-pick"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedId(isSelected ? null : option.id)}
                >
                  <span className="ask-card-index">{option.slotId ?? option.id}</span>
                  <strong>{option.label}</strong>
                  <span>{option.description}</span>
                  {option.consequence && <em>{option.consequence}</em>}
                </button>
                {interview && (
                  <button
                    type="button"
                    className="ask-lock-btn"
                    aria-label={isLocked ? `解锁 ${option.label}` : `锁定 ${option.label}`}
                    aria-pressed={isLocked}
                    onClick={() => void onCommand({
                      kind: 'toggle-lock',
                      messageId,
                      questionId: segment.questionId,
                      revision: segment.revision,
                      optionId: option.id,
                    })}
                  >
                    <IconLock size={12} />
                    {isLocked ? '已锁' : '锁定'}
                  </button>
                )}
              </article>
            )
          })}
        </div>

        <label className="ask-note">
          <span>{selected ? '补充选择理由（可选）' : '都不合适？直接写你的答案'}</span>
          <textarea
            value={note}
            disabled={sending}
            placeholder={selected ? '这个方向最重要的是……' : '输入自定义答案，原文会直接写入决定账本'}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>

        {interview && (
          <div className="ask-reroll">
            <button
              type="button"
              className="ask-secondary-btn"
              onClick={() => setRerollOpen((open) => !open)}
            >
              <IconRetry size={13} />
              重抽未锁定项
            </button>
            {rerollOpen && (
              <div className="ask-reroll-body">
                {(segment.rerollCount ?? 0) >= 2 && (
                  <div className="ask-cost-warning">
                    <strong>这是本轴第三次重抽前提示</strong>
                    <FoundationUsage interview={interview} />
                  </div>
                )}
                <div className="ask-feedback-tags">
                  {FEEDBACK_TAGS.map((tag) => (
                    <label key={tag}>
                      <input
                        type="checkbox"
                        checked={feedbackTags.includes(tag)}
                        onChange={() => setFeedbackTags((current) =>
                          current.includes(tag)
                            ? current.filter((item) => item !== tag)
                            : [...current, tag])}
                      />
                      {tag}
                    </label>
                  ))}
                </div>
                <input
                  className="ask-feedback-note"
                  value={feedbackNote}
                  placeholder="自由补充反馈"
                  onChange={(event) => setFeedbackNote(event.target.value)}
                />
                <button type="button" className="ask-primary-btn" disabled={sending} onClick={() => void reroll()}>
                  <IconSparkle size={13} />
                  确认重抽
                </button>
              </div>
            )}
          </div>
        )}
        {error && <div className="ask-error">{error}</div>}
      </div>

      <footer className="ask-panel-footer">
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
          <IconCheck size={14} />
          {sending ? '处理中…' : '确认并继续'}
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
  return (
    <section className="ask-panel ask-brief-panel" aria-label="Foundation Brief">
      <header className="ask-panel-header">
        <div>
          <span className="ask-eyebrow">Foundation Brief</span>
          <strong>{brief ? '预览' : '可立项'}</strong>
        </div>
        <button
          type="button"
          className="ask-icon-btn"
          aria-label="关闭并暂停"
          onClick={() => void onCommand({ kind: 'pause' })}
        >
          <IconX size={15} />
        </button>
      </header>
      <div className="ask-panel-body">
        {brief ? (
          <>
            <p className="ask-source-summary">{brief.sourceSummary}</p>
            <h2>{brief.narrativeSummary}</h2>
            <div className="ask-brief-anchors">
              {brief.anchors.map((anchor) => (
                <div key={anchor.key}>
                  <span>{anchor.label}</span>
                  <strong>{anchor.value}</strong>
                  {anchor.reason && <small>{anchor.reason}</small>}
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void onCommand({ kind: 'revise-anchor', anchorKey: anchor.key })}
                  >
                    回改
                  </button>
                </div>
              ))}
            </div>
            {brief.unresolved.length > 0 && (
              <p className="ask-unresolved">
                未决项：{brief.unresolved.map((key) => interview.anchors[key].label).join('、')}
              </p>
            )}
          </>
        ) : (
          <>
            <h2>锚点已经足以收束为立项摘要</h2>
            <p className="ask-source-summary">{interview.readinessRationale}</p>
            <div className="ask-brief-anchors">
              {Object.values(interview.anchors).map((anchor) => (
                <div key={anchor.key}>
                  <span>{anchor.label}</span>
                  <strong>
                    {anchor.option?.label
                      ?? anchor.customText
                      ?? (anchor.status === 'na' ? 'N/A' : anchor.status)}
                  </strong>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void onCommand({ kind: 'revise-anchor', anchorKey: anchor.key })}
                  >
                    回改
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        <FoundationUsage interview={interview} />
        {error && <div className="ask-error">{error}</div>}
      </div>
      <footer className="ask-panel-footer">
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
            className="ask-confirm-btn"
            disabled={sending}
            onClick={() => void onCommand({ kind: 'confirm-brief' })}
          >
            <IconCheck size={14} />
            确认 Foundation Brief
          </button>
        ) : (
          <button
            type="button"
            className="ask-confirm-btn"
            disabled={sending}
            onClick={() => void onCommand({ kind: 'generate-brief' })}
          >
            <IconSparkle size={14} />
            生成 Foundation Brief
          </button>
        )}
      </footer>
    </section>
  )
}
