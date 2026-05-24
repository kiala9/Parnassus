import { useEffect, useState } from 'react'
import { IconX } from '../icons'
import { ProviderList } from './ProviderList'

export interface SettingsModalProps {
  onClose: () => void
  initialTab?: 'providers' | 'about'
}

type Tab = 'providers' | 'about'

export function SettingsModal({ onClose, initialTab = 'providers' }: SettingsModalProps) {
  const [tab, setTab] = useState<Tab>(initialTab)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="modal-backdrop"
      onMouseDown={onClose}
      role="dialog"
      aria-label="Settings"
    >
      <div
        className="settings-modal"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="settings-header">
          <h2 className="settings-title">设置</h2>
          <button
            className="settings-close"
            onClick={onClose}
            aria-label="关闭"
          >
            <IconX size={12} />
          </button>
        </header>

        <nav className="settings-tabs" role="tablist">
          <button
            role="tab"
            aria-selected={tab === 'providers'}
            className={`settings-tab${tab === 'providers' ? ' settings-tab-active' : ''}`}
            onClick={() => setTab('providers')}
          >
            Providers
          </button>
          <button
            role="tab"
            aria-selected={tab === 'about'}
            className={`settings-tab${tab === 'about' ? ' settings-tab-active' : ''}`}
            onClick={() => setTab('about')}
          >
            关于
          </button>
        </nav>

        <div className="settings-body">
          {tab === 'providers' && <ProviderList />}
          {tab === 'about' && (
            <div className="settings-about">
              <p>
                <strong>Parnassus</strong> · Muses desktop GUI
              </p>
              <p>
                P1 foundation build · 配置 Provider 后可一键跑章 pipeline
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
