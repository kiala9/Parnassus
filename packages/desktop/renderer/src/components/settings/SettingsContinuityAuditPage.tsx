import React, { useState } from 'react'
import { validateContinuityInterval } from '@muses/writing-contracts'
import { useContinuityAuditConfig } from '../../hooks/use-continuity-audit-config'
import { IconAlertTriangle, IconRetry } from '../icons'

export function SettingsContinuityAuditPage() {
  const { config, save } = useContinuityAuditConfig()
  const [inputValue, setInputValue] = useState<string>('')
  const [costWarning, setCostWarning] = useState<boolean>(false)
  const [isRunning, setIsRunning] = useState<boolean>(false)
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null)

  React.useEffect(() => {
    if (config) {
      setInputValue(String(config.intervalChapters))
      const validation = validateContinuityInterval(config.intervalChapters)
      setCostWarning(validation.billingWarning)
    }
  }, [config])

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
    return <div className="cag-loading" style={{ padding: '24px', color: 'var(--text-4)' }}>正在加载配置...</div>
  }

  return (
    <div className="cag-page" style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '24px', overflowY: 'auto', flex: 1 }}>
      <div className="cag-section" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <h3 style={{ margin: 0, font: '600 14px var(--font-sans)', color: 'var(--text-1)' }}>审计周期 (Continuity Interval)</h3>
        <p className="cag-section-desc" style={{ margin: 0, font: '400 12px var(--font-sans)', color: 'var(--text-4)', lineHeight: 1.5 }}>
          配置连续性安全门（auditor-consistency）的定期运行周期。每过配置的章节数量，缪斯在批准前将强制触发该审计。
        </p>

        <div className="cag-field" style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' }}>
          <label htmlFor="cag-interval-input" style={{ font: '500 11.5px var(--font-sans)', color: 'var(--text-3)' }}>触发间隔（章节）</label>
          <div className="cag-stepper-wrap" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input
              id="cag-interval-input"
              className="settings-input settings-input-num"
              type="number"
              value={inputValue}
              onChange={handleInputChange}
              onBlur={handleBlur}
              min={1}
              max={20}
              style={{
                maxWidth: '120px',
                padding: '7px 10px',
                background: 'var(--surface-hover)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '5px',
                font: '400 12.5px var(--font-sans)',
                color: 'var(--text-1)',
                outline: 'none'
              }}
            />
            <span style={{ font: '400 12px var(--font-sans)', color: 'var(--text-3)' }}>章</span>
          </div>
        </div>

        {costWarning && (
          <div className="cag-warning" style={{
            background: 'rgba(253, 186, 116, 0.08)',
            border: '1px solid rgba(253, 186, 116, 0.32)',
            borderRadius: '6px',
            padding: '10px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
            marginTop: '8px'
          }}>
            <span
              className="cag-warning-title"
              style={{
                font: '600 12px var(--font-sans)',
                color: '#fdba74',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <IconAlertTriangle size={12} aria-hidden="true" />
              高频审计成本提示
            </span>
            <p className="cag-warning-desc" style={{ margin: 0, font: '400 11.5px var(--font-sans)', color: 'var(--text-3)', lineHeight: 1.4 }}>
              当前配置的周期低于 5 章。频繁进行长文本上下文的跨章节连续性审计将大幅增加 Token 消耗与 API 费用。
            </p>
          </div>
        )}
      </div>

      <div className="cag-section border-top" style={{ display: 'flex', flexDirection: 'column', gap: '12px', paddingTop: '20px', borderTop: '1px solid var(--border-subtle)' }}>
        <h3 style={{ margin: 0, font: '600 14px var(--font-sans)', color: 'var(--text-1)' }}>手动运行审计</h3>
        <p className="cag-section-desc" style={{ margin: 0, font: '400 12px var(--font-sans)', color: 'var(--text-4)', lineHeight: 1.5 }}>
          无需等待周期，立即对当前草稿触发一次性连续性审计检查。
        </p>
        <div>
          <button
            className="settings-btn-primary"
            onClick={handleRunNow}
            disabled={isRunning}
            style={{
              padding: '6px 14px',
              background: 'var(--brand)',
              color: '#fff',
              border: 'none',
              borderRadius: '5px',
              font: '600 12px var(--font-sans)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 1px 3px rgba(0,0,0,.28), inset 0 1px 0 rgba(255,255,255,.18)'
            }}
          >
            <IconRetry size={12} className={isRunning ? 'spin' : ''} />
            {isRunning ? '正在运行审计...' : '现在运行审计'}
          </button>
        </div>

        {message && (
          <div className={`cag-toast ${message.type}`} style={{
            marginTop: '10px',
            padding: '6px 12px',
            font: '400 11.5px var(--font-sans)',
            borderRadius: '5px',
            maxWidth: 'fit-content',
            ...(message.type === 'success' ? {
              background: 'rgba(58, 166, 111, 0.12)',
              color: '#3aa66f',
              border: '1px solid rgba(58, 166, 111, 0.3)'
            } : {
              background: 'rgba(229, 116, 113, 0.12)',
              color: '#e57471',
              border: '1px solid rgba(229, 116, 113, 0.3)'
            })
          }}>
            {message.text}
          </div>
        )}
      </div>
    </div>
  )
}
