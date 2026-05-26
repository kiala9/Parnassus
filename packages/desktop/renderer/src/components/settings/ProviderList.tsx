import { useState } from 'react'
import type { ProviderProfile } from '../../../../shared/ipc-contract'
import { useProviders } from '../../hooks/use-providers'
import { IconEdit, IconPlus, IconX } from '../icons'
import { ProviderForm } from './ProviderForm'

type Mode =
  | { kind: 'list' }
  | { kind: 'add' }
  | { kind: 'edit'; profile: ProviderProfile }

export interface ProviderListProps {
  activeId: string | null
  onSelect: (id: string | null) => void
}

export function ProviderList(_props: ProviderListProps) {
  const { providers, add, remove, setActive, test, refresh } = useProviders()
  const [mode, setMode] = useState<Mode>({ kind: 'list' })

  const handleSave = async (profile: ProviderProfile) => {
    await add(profile)
    if (providers.length === 0 && !profile.isActive) {
      // first profile auto-becomes active
      await setActive(profile.id)
    }
    setMode({ kind: 'list' })
    await refresh()
  }

  if (mode.kind === 'add') {
    return (
      <div className="prov-list-host">
        <header className="prov-list-subheader">
          <button
            className="prov-list-back"
            onClick={() => setMode({ kind: 'list' })}
          >
            ← 返回
          </button>
          <h3 className="prov-list-subtitle">添加 Provider</h3>
        </header>
        <ProviderForm
          onSave={handleSave}
          onTest={async (p) => {
            // To test before save, we must save first then test by id;
            // for simplicity P1 saves a draft, tests, leaves it persisted.
            await add(p)
            return test(p.id)
          }}
          onCancel={() => setMode({ kind: 'list' })}
        />
      </div>
    )
  }

  if (mode.kind === 'edit') {
    return (
      <div className="prov-list-host">
        <header className="prov-list-subheader">
          <button
            className="prov-list-back"
            onClick={() => setMode({ kind: 'list' })}
          >
            ← 返回
          </button>
          <h3 className="prov-list-subtitle">编辑 Provider</h3>
        </header>
        <ProviderForm
          initial={mode.profile}
          onSave={handleSave}
          onTest={(p) => test(p.id)}
          onCancel={() => setMode({ kind: 'list' })}
        />
      </div>
    )
  }

  return (
    <div className="prov-list-host">
      {providers.length === 0 ? (
        <div className="prov-list-empty">
          <p>暂未配置 Provider。</p>
          <button
            className="prov-list-add-btn"
            onClick={() => setMode({ kind: 'add' })}
          >
            <IconPlus size={12} /> 添加第一个 Provider
          </button>
        </div>
      ) : (
        <ul className="prov-list">
          {providers.map((p) => (
            <li
              key={p.id}
              className={`prov-row${p.isActive ? ' prov-row-active' : ''}`}
            >
              <button
                className="prov-row-radio"
                onClick={() => void setActive(p.id)}
                title={p.isActive ? '当前活动' : '设为活动'}
                aria-label={p.isActive ? '当前活动' : '设为活动'}
              >
                <span
                  className={`prov-row-dot${p.isActive ? ' prov-row-dot-active' : ''}`}
                />
              </button>
              <div className="prov-row-body">
                <span className="prov-row-label">{p.label}</span>
                <span className="prov-row-sub">{p.defaultModel}</span>
              </div>
              <button
                className="prov-row-icon"
                onClick={() => setMode({ kind: 'edit', profile: p })}
                title="编辑"
                aria-label="编辑"
              >
                <IconEdit size={11} />
              </button>
              <button
                className="prov-row-icon prov-row-icon-danger"
                onClick={() => void remove(p.id)}
                title="删除"
                aria-label="删除"
              >
                <IconX size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {providers.length > 0 && (
        <button
          className="prov-list-add-btn prov-list-add-btn-footer"
          onClick={() => setMode({ kind: 'add' })}
        >
          <IconPlus size={12} /> 添加 Provider
        </button>
      )}
    </div>
  )
}
