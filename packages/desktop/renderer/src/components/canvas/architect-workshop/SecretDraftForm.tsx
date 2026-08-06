/**
 * Architect-b secret author-confirmation editor.
 * authorApproved may become true only when revealSchedule is non-empty.
 */
import { useCallback, useId, useMemo } from 'react'
import type { SecretCodexEntry } from '@muses/writing-contracts'

const SECRET_KINDS = [
  { value: 'culprit', label: '真凶 (culprit)' },
  { value: 'trick', label: '手法 (trick)' },
  { value: 'motive', label: '动机 (motive)' },
  { value: 'identity', label: '身份 (identity)' },
  { value: 'other', label: '其他 (other)' },
] as const

const SECRET_STATUSES = [
  { value: 'hidden', label: '隐藏' },
  { value: 'revealed', label: '已揭示' },
  { value: 'retracted', label: '已收回' },
] as const

export type SecretDraftData = SecretCodexEntry['data']

export interface SecretDraftFormProps {
  readonly data: SecretDraftData
  readonly onChange: (data: SecretDraftData) => void
  /** When true, all controls are disabled and onChange never fires. */
  readonly readOnly?: boolean
  readonly disabled?: boolean
}

/** UI + contract gate: approval requires non-blank revealSchedule. */
export function canApproveSecret(data: Pick<SecretDraftData, 'revealSchedule'>): boolean {
  return (data.revealSchedule?.trim() ?? '').length > 0
}

export function secretApprovalValidation(
  data: Pick<SecretDraftData, 'authorApproved' | 'revealSchedule'>,
): { ok: boolean; message: string } {
  if (data.authorApproved && !canApproveSecret(data)) {
    return {
      ok: false,
      message: 'authorApproved 需要非空 revealSchedule（作者确认揭示节奏后才能勾选）',
    }
  }
  if (!data.authorApproved && !canApproveSecret(data)) {
    return {
      ok: true,
      message: '草稿未确认：填写 revealSchedule 后方可作者确认',
    }
  }
  if (data.authorApproved) {
    return { ok: true, message: '已作者确认（含 revealSchedule）' }
  }
  return { ok: true, message: '可确认：revealSchedule 已填写' }
}

export function SecretDraftForm({
  data,
  onChange,
  readOnly = false,
  disabled = false,
}: SecretDraftFormProps) {
  const locked = readOnly || disabled
  const instanceId = useId()
  const idText = `${instanceId}-secret-text`
  const idKind = `${instanceId}-secret-kind`
  const idStatus = `${instanceId}-secret-status`
  const idSchedule = `${instanceId}-secret-reveal-schedule`

  const patch = useCallback(
    (next: Partial<SecretDraftData>) => {
      if (locked) return
      onChange({ ...data, ...next })
    },
    [data, onChange, locked],
  )

  const validation = useMemo(() => secretApprovalValidation(data), [data])
  const canApprove = canApproveSecret(data)
  /** 未填 revealSchedule 时不可开启确认（已确认时仍允许取消）。 */
  const approvalDisabled = locked || (!canApprove && !data.authorApproved)

  const toggleApproval = useCallback(() => {
    if (locked) return
    const want = !data.authorApproved
    if (want && !canApprove) return
    patch({ authorApproved: want })
  }, [locked, data.authorApproved, canApprove, patch])

  return (
    <div
      className="secret-draft-form"
      data-testid="secret-draft-form"
      data-readonly={locked ? 'true' : 'false'}
      data-instance-id={instanceId}
    >
      <fieldset className="secret-draft-fieldset" disabled={locked}>
        {/* 决策/动作类控件先行：类型/状态/revealSchedule/作者确认 必须在首屏
         * 可达（作者确认是终稿 preflight 的 gate），长正文 textarea 放最后。 */}
        <div className="acd-field">
          <label className="acd-label" htmlFor={idKind}>
            类型
          </label>
          <select
            id={idKind}
            className="acd-select"
            data-testid="secret-kind"
            value={data.secretKind}
            disabled={locked}
            onChange={(e) =>
              patch({ secretKind: e.target.value as SecretDraftData['secretKind'] })
            }
          >
            {SECRET_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </div>

        <div className="acd-field">
          <label className="acd-label" htmlFor={idStatus}>
            状态
          </label>
          <select
            id={idStatus}
            className="acd-select"
            data-testid="secret-status"
            value={data.status}
            disabled={locked}
            onChange={(e) =>
              patch({ status: e.target.value as SecretDraftData['status'] })
            }
          >
            {SECRET_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <div className="acd-field">
          <label className="acd-label" htmlFor={idSchedule}>
            revealSchedule（揭示节奏）
          </label>
          <input
            id={idSchedule}
            className="acd-input"
            type="text"
            data-testid="secret-reveal-schedule"
            value={data.revealSchedule ?? ''}
            placeholder="例：卷二中段公开"
            readOnly={locked}
            disabled={locked}
            onChange={(e) => {
              const revealSchedule = e.target.value
              if (data.authorApproved && revealSchedule.trim().length === 0) {
                patch({ revealSchedule, authorApproved: false })
              } else {
                patch({ revealSchedule })
              }
            }}
          />
        </div>

        <div className="acd-field">
          <div
            className={`secret-approval${data.authorApproved ? ' is-approved' : ''}`}
          >
            <div className="secret-approval-text">
              <span className="secret-approval-label">作者确认 (authorApproved)</span>
              {!canApprove ? (
                <span className="secret-approval-hint">需先填写 revealSchedule</span>
              ) : null}
            </div>
            <span
              role="switch"
              tabIndex={approvalDisabled ? -1 : 0}
              aria-checked={data.authorApproved}
              aria-disabled={approvalDisabled}
              aria-label="作者确认"
              data-testid="secret-author-approved"
              className={`skill-toggle skill-toggle-lg${data.authorApproved ? ' is-on' : ''}${approvalDisabled ? ' is-disabled' : ''}`}
              onClick={toggleApproval}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  toggleApproval()
                }
              }}
            >
              <span className="skill-toggle-knob" />
            </span>
          </div>
          <p
            className="acd-validation"
            data-testid="secret-approval-validation"
            data-ok={validation.ok ? 'true' : 'false'}
            role="status"
          >
            {validation.message}
          </p>
        </div>

        <div className="acd-field">
          <label className="acd-label" htmlFor={idText}>
            秘密正文
          </label>
          <textarea
            id={idText}
            className="acd-textarea"
            data-testid="secret-text"
            value={data.text}
            readOnly={locked}
            disabled={locked}
            onChange={(e) => patch({ text: e.target.value })}
          />
        </div>
      </fieldset>
    </div>
  )
}
