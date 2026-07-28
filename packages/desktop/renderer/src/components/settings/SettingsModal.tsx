import { useEffect, useState } from 'react'
import { ProviderList } from './ProviderList'
import { ProviderDetail } from './ProviderDetail'
import { SettingsLogsPage } from './SettingsLogsPage'
import { SettingsPromptsPage } from './SettingsPromptsPage'
import { SettingsSkillsPage } from './SettingsSkillsPage'
import { SettingsRoutingPage } from './SettingsRoutingPage'
import { SettingsContinuityAuditPage } from './SettingsContinuityAuditPage'
import { SettingsTemplateManagerPage } from './SettingsTemplateManagerPage'
import { RunsKanbanPage } from './RunsKanbanPage'
import { LiveRunStatusBadge } from './LiveRunStatusBadge'
import { useLiveRuns } from '../../hooks/use-live-runs'
import {
  IconActivity,
  IconAlertTriangle,
  IconBookshelf,
  IconClock,
  IconCog,
  IconRoute,
  IconShield,
  IconSparkles,
  IconTerminalSquare,
  IconX,
} from '../icons'
import './onflight-board.css'


export interface SettingsModalProps {
  onClose: () => void
  initialPage?: Page
  initialSelectedId?: string
}

type Page = 'live-runs' | 'providers' | 'routing' | 'prompts' | 'skills' | 'logs' | 'continuity-audit' | 'template-manager'

interface PageMeta {
  id: Page
  label: string
  hint: string
  Icon: typeof IconActivity
}

const PAGES: PageMeta[] = [
  { id: 'live-runs', label: '运行中', hint: '在飞 run 看板 · 监控与控制', Icon: IconActivity },
  { id: 'providers', label: 'Providers', hint: '模型来源、API key、采样参数', Icon: IconCog },
  { id: 'routing',   label: 'Routing',   hint: '为各智能体（缪斯）配置模型与节拍', Icon: IconRoute },
  { id: 'continuity-audit', label: '连续性审计', hint: '审计周期与手动运行', Icon: IconShield },
  { id: 'prompts',   label: '提示词',     hint: '内置预设 + 自定义指令',         Icon: IconSparkles },
  { id: 'skills',    label: 'Skills',    hint: '可激活的写作技能包',           Icon: IconSparkles },
  { id: 'logs',      label: '日志',       hint: '请求记录与错误追踪',           Icon: IconTerminalSquare },
  { id: 'template-manager', label: '模板管理', hint: '版本历史 · 变量 · 书绑定',  Icon: IconBookshelf },
]

const VERSION_LABEL = 'Parnassus · v0.4 · preview'

export function SettingsModal({ onClose, initialPage = 'providers', initialSelectedId }: SettingsModalProps) {
  const [page, setPage] = useState<Page>(initialPage)
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null)
  
  const { runs, loading } = useLiveRuns()
  const liveCount = runs.filter(r => r.status === 'running' || r.status === 'blocked').length
  const blockedCount = runs.filter(r => r.status === 'blocked').length

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const meta = PAGES.find((p) => p.id === page) ?? PAGES[0]!

  return (
    <div
      className="modal-backdrop"
      onMouseDown={onClose}
      role="dialog"
      aria-label="设置"
    >
      <div
        className="settings-modal"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <aside className="settings-nav">
          <div className="settings-nav-header">设置</div>
          <div className="settings-nav-list">
            {PAGES.map((p) => {
              const I = p.Icon
              return (
                <button
                  key={p.id}
                  className={`settings-nav-item${page === p.id ? ' is-active' : ''}`}
                  onClick={() => setPage(p.id)}
                  aria-current={page === p.id ? 'page' : undefined}
                >
                  <span className="settings-nav-icon"><I size={17} /></span>
                  <span className="settings-nav-body">
                    <span className="settings-nav-label">{p.label}</span>
                    <span className="settings-nav-hint">{p.hint}</span>
                  </span>
                  {p.id === 'live-runs' && (
                    <LiveRunStatusBadge runs={runs} loading={loading} />
                  )}
                </button>
              )
            })}
          </div>
          <div className="settings-nav-foot">
            <span className="settings-nav-version">{VERSION_LABEL}</span>
          </div>
        </aside>
        <section className="settings-pane">
          <header className={`settings-pane-header${page === 'live-runs' ? ' settings-pane-header--live' : ''}`}>
            <div className="settings-pane-identity">
              {page === 'live-runs' && <span className="settings-live-orbit" aria-hidden="true" />}
              <div className="settings-pane-title">
                <h2>
                  {meta.label}
                </h2>
                <p>
                  {page === 'live-runs'
                    ? '当前写作管线、人工安全阀与最近 5 分钟结果'
                    : meta.hint}
                </p>
              </div>
            </div>
            {page === 'live-runs' && (
              <div className="settings-live-facts" aria-label="运行摘要">
                <span className="settings-live-fact">
                  <IconActivity size={12} />
                  <span><strong>{liveCount} 个在飞</strong><small>自动同步</small></span>
                </span>
                <span className={`settings-live-fact${blockedCount > 0 ? ' is-attention' : ''}`}>
                  <IconAlertTriangle size={12} />
                  <span>
                    <strong>{blockedCount > 0 ? `${blockedCount} 个待处理` : '无待处理'}</strong>
                    <small>人工安全阀</small>
                  </span>
                </span>
                <span className="settings-live-fact">
                  <IconClock size={12} />
                  <span><strong>5 分钟</strong><small>结果窗口</small></span>
                </span>
              </div>
            )}
            <button className="settings-close" onClick={onClose} aria-label="关闭">
              <IconX size={11} />
            </button>
          </header>
          <div className="settings-pane-body">
            {page === 'live-runs' && <RunsKanbanPage onClose={onClose} />}
            {page === 'providers' && (
              <div className="prov-page">
                <ProviderList activeId={activeProviderId} onSelect={setActiveProviderId} />
                <ProviderDetail providerId={activeProviderId} />
              </div>
            )}
            {page === 'prompts' && (
              <SettingsPromptsPage
                {...(initialSelectedId !== undefined ? { initialSelectedId } : {})}
              />
            )}
            {page === 'skills' && (
              <SettingsSkillsPage
                {...(initialSelectedId !== undefined ? { initialSelectedId } : {})}
              />
            )}
            {page === 'routing' && <SettingsRoutingPage />}
            {page === 'continuity-audit' && <SettingsContinuityAuditPage />}
            {page === 'logs' && <SettingsLogsPage />}
            {page === 'template-manager' && <SettingsTemplateManagerPage />}
          </div>
        </section>
      </div>
    </div>
  )
}
