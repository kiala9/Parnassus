import React, { useState } from 'react'
import { validateContinuityInterval } from '@muses/writing-contracts'
import type { ContinuityIntervalSuggestion } from '@muses/writing-contracts'
import type { ContinuityAuditStateView } from '../../types/global'
import { useContinuityAuditConfig } from '../../hooks/use-continuity-audit-config'
import { IconAlertTriangle, IconRetry, IconTrending } from '../icons'

export function SettingsContinuityAuditPage() {
  const { config, save } = useContinuityAuditConfig()
  const [runtimeState, setRuntimeState] = useState<ContinuityAuditStateView | null>(null)
  const [resolvingPatchId, setResolvingPatchId] = useState<string | null>(null)
  const [resolvingSidecar, setResolvingSidecar] = useState<boolean>(false)
  const [inputValue, setInputValue] = useState<string>('')
  const [costWarning, setCostWarning] = useState<boolean>(false)
  const [isRunning, setIsRunning] = useState<boolean>(false)
  const [resolvingSuggestionId, setResolvingSuggestionId] = useState<string | null>(null)
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const refreshRequestIdRef = React.useRef(0)
  const mountedRef = React.useRef(true)

  const refreshRuntimeState = React.useCallback(async () => {
    const requestId = ++refreshRequestIdRef.current
    const next = await window.muses?.continuityAudit?.getState?.()
    if (next && mountedRef.current && requestId === refreshRequestIdRef.current) {
      setRuntimeState(next)
    }
  }, [])

  React.useEffect(() => () => {
    mountedRef.current = false
  }, [])

  React.useEffect(() => {
    if (config) {
      setInputValue(String(config.intervalChapters))
      const validation = validateContinuityInterval(config.intervalChapters)
      setCostWarning(validation.billingWarning)
    }
  }, [config])

  React.useEffect(() => {
    void refreshRuntimeState()
    const offMusesEvent = window.muses?.events?.onMusesEvent?.((event) => {
      if (event.type === 'continuity.intervalSuggestion') {
        void refreshRuntimeState()
      }
    })
    const offGateUpdated = window.muses?.continuityAudit?.onGateUpdated?.(() => {
      void refreshRuntimeState()
    })
    return () => {
      offMusesEvent?.()
      offGateUpdated?.()
    }
  }, [refreshRuntimeState])

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInputValue(e.target.value)
    const val = parseFloat(e.target.value)
    if (!isNaN(val)) {
      const validation = validateContinuityInterval(val)
      setCostWarning(validation.billingWarning)
    }
  }

  const handleBlur = () => {
    const val = parseFloat(inputValue)
    if (isNaN(val) || val < 1) {
      setInputValue(String(config?.intervalChapters ?? 10))
      const validation = validateContinuityInterval(config?.intervalChapters ?? 10)
      setCostWarning(validation.billingWarning)
    } else {
      const validation = validateContinuityInterval(val)
      setInputValue(String(validation.value))
      setCostWarning(validation.billingWarning)
      if (config && validation.value !== config.intervalChapters) {
        void save({ intervalChapters: validation.value })
      }
    }
  }

  const handleResolveIntervalSuggestion = async (
    suggestion: ContinuityIntervalSuggestion,
    action: 'accept' | 'dismiss',
  ) => {
    setResolvingSuggestionId(suggestion.id)
    setMessage(null)
    try {
      const next = await window.muses.continuityAudit.resolveIntervalSuggestion({
        suggestionId: suggestion.id,
        action,
      })
      setRuntimeState(next)
      if (action === 'accept') {
        setMessage({ text: '已为本书调大审计间隔', type: 'success' })
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setMessage({ text: `建议处理失败: ${msg}`, type: 'error' })
    } finally {
      setResolvingSuggestionId(null)
    }
  }

  const handleResolveSidecar = async (action: 'confirm' | 'override-unavailable') => {
    setResolvingSidecar(true)
    setMessage(null)
    try {
      await window.muses.continuityAudit.resolveSidecar({ action })
      await refreshRuntimeState()
      setMessage({
        text: action === 'confirm' ? '已确认 CA 侧车决策' : '已记录 CA 不可用覆盖',
        type: 'success',
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setMessage({ text: `侧车处理失败: ${msg}`, type: 'error' })
    } finally {
      setResolvingSidecar(false)
    }
  }

  const handleRulePatchAction = async (patchId: string, action: 'apply' | 'reject') => {
    setResolvingPatchId(patchId)
    setMessage(null)
    try {
      if (action === 'apply') {
        await window.muses.continuityAudit.applyRulePatch(patchId)
      } else {
        await window.muses.continuityAudit.rejectRulePatch(patchId)
      }
      await refreshRuntimeState()
      setMessage({
        text: action === 'apply' ? '规则回写已批准' : '规则回写已拒绝',
        type: 'success',
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setMessage({ text: `规则回写处理失败: ${msg}`, type: 'error' })
    } finally {
      setResolvingPatchId(null)
    }
  }

  const handleRunNow = async () => {
    setIsRunning(true)
    setMessage(null)
    try {
      await window.muses.continuityAudit.runNow()
      setMessage({ text: '审计运行指令发送成功', type: 'success' })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setMessage({ text: `运行失败: ${msg}`, type: 'error' })
    } finally {
      setIsRunning(false)
    }
  }

  if (!config) {
    return <div className="cag-loading" role="status" aria-live="polite">正在加载配置...</div>
  }

  const pendingIntervalSuggestion = runtimeState?.continuityIntervalSuggestions.find(
    (suggestion) => suggestion.status === 'pending',
  )
  const pendingRulePatches = (runtimeState?.ruleWritebackPatches ?? []).filter(
    (patch) => patch.status === 'pending',
  )
  const maskStatusById = new Map(
    (runtimeState?.cpfSuppressionMasks ?? []).map((mask) => [mask.maskId, mask.status]),
  )

  return (
    <div className="cag-page">
      <div className="cag-section">
        <h3 className="cag-section-title">审计周期 (Continuity Interval)</h3>
        <p className="cag-section-desc">
          配置连续性安全门（auditor-consistency）的定期运行周期。每过配置的章节数量，缪斯在批准前将强制触发该审计。
        </p>

        <div className="cag-field">
          <label className="cag-field-label" htmlFor="cag-interval-input">触发间隔（章节）</label>
          <div className="cag-stepper-wrap">
            <input
              id="cag-interval-input"
              className="settings-input settings-input-num"
              type="number"
              value={inputValue}
              onChange={handleInputChange}
              onBlur={handleBlur}
              min={1}
              max={20}
            />
            <span className="cag-stepper-unit">章</span>
          </div>
        </div>

        {costWarning && (
          <div className="cag-warning">
            <span className="cag-warning-title">
              <IconAlertTriangle size={12} aria-hidden="true" />
              高频审计成本提示
            </span>
            <p className="cag-warning-desc">
              当前配置的周期低于 5 章。频繁进行长文本上下文的跨章节连续性审计将大幅增加 Token 消耗与 API 费用。
            </p>
          </div>
        )}

        {runtimeState?.continuityIntervalOverride !== undefined && (
          <div className="cag-book-override">
            <IconTrending size={12} aria-hidden="true" />
            本书覆盖间隔：{runtimeState.continuityIntervalOverride} 章
          </div>
        )}

        {pendingIntervalSuggestion && (
          <div className="cag-interval-suggestion">
            <div className="cag-interval-suggestion-main">
              <IconTrending size={14} aria-hidden="true" className="cag-interval-suggestion-icon" />
              <div className="cag-interval-suggestion-text">
                <span className="cag-interval-suggestion-title">
                  本书连续 {pendingIntervalSuggestion.triggerPasses} 次通过连续性审计
                </span>
                <span className="cag-interval-suggestion-desc">
                  可将本书审计间隔从 {pendingIntervalSuggestion.currentIntervalChapters} 章调至 {pendingIntervalSuggestion.suggestedIntervalChapters} 章，减少长上下文审计消耗。
                </span>
              </div>
            </div>
            <div className="cag-interval-suggestion-actions">
              <button
                type="button"
                className="settings-btn-primary"
                disabled={resolvingSuggestionId === pendingIntervalSuggestion.id}
                onClick={() => void handleResolveIntervalSuggestion(pendingIntervalSuggestion, 'accept')}
              >
                允许
              </button>
              <button
                type="button"
                className="settings-btn-ghost"
                disabled={resolvingSuggestionId === pendingIntervalSuggestion.id}
                onClick={() => void handleResolveIntervalSuggestion(pendingIntervalSuggestion, 'dismiss')}
              >
                忽略
              </button>
            </div>
          </div>
        )}
      </div>

      {runtimeState?.caSidecar?.requiresSecondConfirmation && (
        <div className="cag-section border-top">
          <h3 className="cag-section-title">CA 侧车确认</h3>
          <p className="cag-section-desc">
            连续性审计已 settle，但仍需确认预先选择的普通审计决策后才能继续。
          </p>
          <div className="cag-interval-suggestion-actions">
            <button
              type="button"
              className="settings-btn-primary"
              disabled={resolvingSidecar}
              onClick={() => void handleResolveSidecar('confirm')}
            >
              确认继续
            </button>
          </div>
        </div>
      )}

      {pendingRulePatches.length > 0 && (
        <div className="cag-section border-top">
          <h3 className="cag-section-title">待审规则回写</h3>
          <p className="cag-section-desc">
            以下书本级规则补丁由 CPF 抑制掩码触发，需手动批准或拒绝后方可写入。
          </p>
          {pendingRulePatches.map((patch) => (
            <div key={patch.id} className="cag-interval-suggestion">
              {(() => {
                const canApply = patch.sourceMaskIds.length > 0 && patch.sourceMaskIds.every(
                  (maskId) => maskStatusById.get(maskId) === 'active',
                )
                return (
                  <>
                    <div className="cag-interval-suggestion-main">
                      <div className="cag-interval-suggestion-text">
                        <span className="cag-interval-suggestion-title">
                          {patch.entityId} · {patch.ruleFamily}
                        </span>
                        <span className="cag-interval-suggestion-desc">{patch.rationale}</span>
                      </div>
                    </div>
                    <div className="cag-interval-suggestion-actions">
                      <button
                        type="button"
                        className="settings-btn-primary"
                        disabled={!canApply || resolvingPatchId === patch.id}
                        title={canApply ? undefined : '关联的 CPF 掩码已失效，无法批准'}
                        onClick={() => void handleRulePatchAction(patch.id, 'apply')}
                      >
                        批准
                      </button>
                      <button
                        type="button"
                        className="settings-btn-ghost"
                        disabled={resolvingPatchId === patch.id}
                        onClick={() => void handleRulePatchAction(patch.id, 'reject')}
                      >
                        拒绝
                      </button>
                    </div>
                  </>
                )
              })()}
            </div>
          ))}
        </div>
      )}

      <div className="cag-section border-top">
        <h3 className="cag-section-title">手动运行审计</h3>
        <p className="cag-section-desc">
          无需等待周期，立即对当前草稿触发一次性连续性审计检查。
        </p>
        <div>
          <button
            className="settings-btn-primary cag-run-btn"
            onClick={handleRunNow}
            disabled={isRunning}
          >
            <IconRetry size={12} className={isRunning ? 'cag-spin' : ''} />
            {isRunning ? '正在运行审计...' : '现在运行审计'}
          </button>
        </div>

        {message && (
          <div className={`cag-toast ${message.type}`} role="status" aria-live="polite">
            {message.text}
          </div>
        )}
      </div>
    </div>
  )
}
