import { useEffect, useState } from 'react'
import { ProviderList } from './ProviderList'
import { ProviderDetail } from './ProviderDetail'
import { SettingsLogsPage } from './SettingsLogsPage'
import { SettingsPromptsPage } from './SettingsPromptsPage'
import { SettingsSkillsPage } from './SettingsSkillsPage'
import { SettingsRoutingPage } from './SettingsRoutingPage'
import { SettingsContinuityAuditPage } from './SettingsContinuityAuditPage'
import { SettingsTemplateManagerPage } from './SettingsTemplateManagerPage'
import { IconSettings, IconSparkle, IconTerminal, IconX, IconShield, IconLibrary } from '../icons'


export interface SettingsModalProps {
  onClose: () => void
  initialPage?: Page
  initialSelectedId?: string
}

type Page = 'providers' | 'routing' | 'prompts' | 'skills' | 'logs' | 'continuity-audit' | 'template-manager'

interface PageMeta {
  id: Page
  label: string
  hint: string
  Icon: typeof IconSettings
}

const PAGES: PageMeta[] = [
  { id: 'providers', label: 'Providers', hint: '模型来源、API key、采样参数', Icon: IconSettings },
  { id: 'routing',   label: 'Routing',   hint: '为各智能体（缪斯）配置模型与节拍', Icon: IconSettings },
  { id: 'continuity-audit', label: '连续性审计', hint: '审计周期与手动运行', Icon: IconShield },
  { id: 'prompts',   label: '提示词',     hint: '内置预设 + 自定义指令',         Icon: IconSparkle },
  { id: 'skills',    label: 'Skills',    hint: '可激活的写作技能包',           Icon: IconSparkle },
  { id: 'logs',      label: '日志',       hint: '请求记录与错误追踪',           Icon: IconTerminal },
  { id: 'template-manager', label: '模板管理', hint: '版本历史 · 变量 · 书绑定',  Icon: IconLibrary },
]

const VERSION_LABEL = 'Parnassus · v0.4 — preview'

export function SettingsModal({ onClose, initialPage = 'providers', initialSelectedId }: SettingsModalProps) {
  const [page, setPage] = useState<Page>(initialPage)
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null)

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
                >
                  <span className="settings-nav-icon"><I size={14} /></span>
                  <span className="settings-nav-body">
                    <span className="settings-nav-label">{p.label}</span>
                    <span className="settings-nav-hint">{p.hint}</span>
                  </span>
                </button>
              )
            })}
          </div>
          <div className="settings-nav-foot">
            <span className="settings-nav-version">{VERSION_LABEL}</span>
          </div>
        </aside>
        <section className="settings-pane">
          <header className="settings-pane-header">
            <div>
              <h2>{meta.label}</h2>
              <p>{meta.hint}</p>
            </div>
            <button className="settings-close" onClick={onClose} aria-label="关闭">
              <IconX size={11} />
            </button>
          </header>
          <div className="settings-pane-body">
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
