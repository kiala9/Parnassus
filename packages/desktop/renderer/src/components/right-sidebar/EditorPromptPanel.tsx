import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SelectionRect } from './EditorSelectionOverlay'
import {
  IconSparkle,
  IconChevronDown,
  IconArrowUp,
  IconQuote,
  IconSettings,
  IconPaperclip,
  IconCheck,
} from '../icons'
import { useEditorPresets } from '../../contexts/PromptsContext'
import { useSettings } from '../../contexts/SettingsContext'
import { useProviders } from '../../hooks/use-providers'
import { flattenEnabledModels, getDefaultModelOption } from '../../utils/model-selection'
import type { Prompt } from '../../../../shared/ipc-contract'

interface PresetsMenuProps {
  presets: Prompt[]
  onPick: (p: Prompt) => void
  onOpenSettings: () => void
}

interface PresetGroup {
  group: string
  items: Prompt[]
}

function groupPresets(presets: Prompt[]): PresetGroup[] {
  const map = new Map<string, Prompt[]>()
  for (const p of presets) {
    const g = p.group ?? '其他'
    if (!map.has(g)) map.set(g, [])
    map.get(g)!.push(p)
  }
  return Array.from(map.entries()).map(([group, items]) => ({ group, items }))
}

function PresetsMenu({ presets, onPick, onOpenSettings }: PresetsMenuProps) {
  const groups = useMemo(() => groupPresets(presets), [presets])
  return (
    <div className="presets-menu" role="menu">
      <div className="presets-body">
        {groups.map((g, gi) => (
          <div key={gi} className="presets-section">
            <div className="presets-section-title">{g.group}</div>
            {g.items.map((p) => (
              <button
                key={p.id}
                className="presets-item"
                onClick={() => onPick(p)}
                role="menuitem"
              >
                <span className="presets-label">{p.label}</span>
                {p.desc && <span className="presets-desc">{p.desc}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="presets-footer">
        <button className="presets-settings" onClick={onOpenSettings} role="menuitem">
          <IconSettings size={11} /> Prompt Settings…
        </button>
      </div>
    </div>
  )
}

export interface EditorPromptPanelProps {
  selectedText: string
  anchorRect: SelectionRect
  paneRect: DOMRect | null
  onClose: () => void
  onOpenSettings?: (opts?: { selectedId?: string }) => void
  onSend?: (params: {
    promptId: string
    instruction: string
    attach: string[]
    modelOverride?: string
    /** Display name of the effective model (override or default) for the bar. */
    modelLabel?: string
  }) => void
  sending?: boolean
  chapterLocked?: boolean
}

export function EditorPromptPanel({
  selectedText,
  anchorRect,
  paneRect,
  onClose,
  onOpenSettings,
  onSend,
  sending = false,
  chapterLocked = false,
}: EditorPromptPanelProps) {
  const presets = useEditorPresets()
  const { openSettings } = useSettings()
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [activePreset, setActivePreset] = useState<Prompt | null>(null)
  const [text, setText] = useState('')
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)

  const [attachOpen, setAttachOpen] = useState(false)
  const [attachToggles, setAttachToggles] = useState<Record<string, boolean>>({
    storySoFar: true,
    characters: true,
    hooks: true,
    bible: true,
  })
  const { profiles } = useProviders()
  const modelOptions = useMemo(() => flattenEnabledModels(profiles), [profiles])
  const defaultModel = useMemo(() => getDefaultModelOption(profiles), [profiles])
  const [modelOverride, setModelOverride] = useState<string | undefined>(undefined)

  useEffect(() => {
    const onClick = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (
        !target.closest('.presets-menu') &&
        !target.closest('.presets-trigger')
      ) {
        setPresetsOpen(false)
      }
      if (
        !target.closest('.chip-menu') &&
        !target.closest('.attach-trigger')
      ) {
        setAttachOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setPresetsOpen(false)
        setAttachOpen(false)
        onClose()
      }
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  useLayoutEffect(() => {
    if (!anchorRect || !paneRect || !panelRef.current) return
    const margin = 8
    const width = Math.max(240, paneRect.width - margin * 2)
    const panelH = panelRef.current.offsetHeight || 180
    const vh = window.innerHeight
    const left = paneRect.left + margin
    let top = anchorRect.top + 4
    if (top + panelH > vh - 12) {
      top = Math.max(12, vh - panelH - 12)
    }
    setPos({ top, left, width })
  }, [anchorRect, paneRect])

  if (typeof document === 'undefined') return null

  const handleSendClick = () => {
    if (!onSend) return
    const activeAttaches = Object.entries(attachToggles)
      .filter(([_, active]) => active)
      .map(([key]) => key)
    // Resolve the effective model name (the override, or the default the panel
    // shows as selected) so the responding bar can display which model is running.
    const effectiveModel = modelOverride
      ? modelOptions.find((o) => o.key === modelOverride)
      : defaultModel
    const modelLabel = effectiveModel?.model.name
    onSend({
      promptId: activePreset ? activePreset.id : 'custom',
      instruction: text.trim(),
      attach: activeAttaches,
      ...(modelOverride ? { modelOverride } : {}),
      ...(modelLabel ? { modelLabel } : {}),
    })
    onClose()
  }

  const node = (
    <div
      ref={panelRef}
      className="ed-prompt-panel"
      style={pos ? { top: `${pos.top}px`, left: `${pos.left}px`, width: `${pos.width}px` } : { visibility: 'hidden' }}
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label="Prompt panel"
    >
      <div className="ed-pp-quote">
        <span className="ed-pp-quote-icon" aria-hidden="true">
          <IconQuote size={12} />
        </span>
        <span className="ed-pp-quote-text">{selectedText || '（无选区）'}</span>
      </div>
      <div className="ed-pp-body">
        <textarea
          className="ed-pp-input"
          placeholder={
            activePreset
              ? `已选预设 · ${activePreset.label}，可继续补充…`
              : '描述你想对这段做什么…'
          }
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoFocus
        />
        <div className="ed-pp-placeholder-tip" style={{ fontSize: '10.5px', color: 'var(--text-4)', marginTop: '4px', display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
          <span>可用占位:</span>
          <span>{`{选区}`}</span>
          <span>{`{前文}`}</span>
          <span>{`{后文}`}</span>
          <span>{`{前情}`}</span>
          <span>{`{相关角色}`}</span>
          <span>{`{相关钩子}`}</span>
          <span>{`{世界观}`}</span>
        </div>
        <div className="ed-pp-actions">
          <div className="presets-host" style={{ display: 'flex', alignItems: 'center' }}>
            <button
              className={`presets-trigger${activePreset ? ' presets-trigger-has' : ''}`}
              onClick={() => setPresetsOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={presetsOpen}
            >
              <IconSparkle size={11} />
              <span>{activePreset ? activePreset.label : 'Presets'}</span>
              <IconChevronDown size={10} />
            </button>
            {presetsOpen && (
              <PresetsMenu
                presets={presets}
                onPick={(p) => {
                  setActivePreset(p)
                  setPresetsOpen(false)
                }}
                onOpenSettings={() => {
                  setPresetsOpen(false)
                  const opts = activePreset?.id ? { selectedId: activePreset.id } : {}
                  if (onOpenSettings) {
                    onOpenSettings(opts)
                  } else {
                    openSettings({ page: 'prompts', ...opts })
                  }
                }}
              />
            )}

            {/* Attach dropdown menu trigger */}
            <div className="presets-host attach-host" style={{ marginLeft: '8px', position: 'relative' }}>
              <button
                type="button"
                className={`presets-trigger attach-trigger${attachOpen ? ' presets-trigger-has' : ''}`}
                style={{ padding: '0 6px', background: 'transparent', border: 'none', color: 'var(--text-3)' }}
                onClick={() => setAttachOpen((o) => !o)}
                title="添加上下文及选择模型"
                aria-label="添加上下文及选择模型"
              >
                <IconPaperclip size={13} />
              </button>
              {attachOpen && (
                <div className="chip-menu" style={{ position: 'absolute', bottom: '100%', left: 0, zIndex: 100, width: '220px', background: 'var(--color-panel)', border: '1px solid var(--border-default)', borderRadius: 'var(--r-md)', boxShadow: 'var(--shadow-lg)', padding: '6px' }}>
                  <div className="cm-section" style={{ padding: '4px 6px' }}>
                    <div className="cm-section-title" style={{ fontSize: '10.5px', fontWeight: 600, color: 'var(--text-4)', textTransform: 'uppercase', marginBottom: '4px' }}>添加上下文</div>
                    {[
                      { key: 'storySoFar', label: '前情摘要 ({前情})' },
                      { key: 'characters', label: '相关角色 ({相关角色})' },
                      { key: 'hooks', label: '相关预留钩子 ({相关钩子})' },
                      { key: 'bible', label: '设定集世界观 ({世界观})' },
                    ].map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className="cm-item"
                        style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px', background: 'transparent', border: 'none', borderRadius: '4px', cursor: 'pointer', textAlign: 'left', color: 'var(--text-2)' }}
                        onClick={() => setAttachToggles((prev) => ({ ...prev, [opt.key]: !prev[opt.key] }))}
                      >
                        <span style={{ fontSize: '12px' }}>{opt.label}</span>
                        {attachToggles[opt.key] && <IconCheck size={11} style={{ color: 'var(--brand)' }} />}
                      </button>
                    ))}
                  </div>
                  
                  <div className="cm-section" style={{ padding: '4px 6px', borderTop: '1px solid var(--border-subtle)', marginTop: '4px' }}>
                    <div className="cm-section-title" style={{ fontSize: '10.5px', fontWeight: 600, color: 'var(--text-4)', textTransform: 'uppercase', marginBottom: '4px' }}>选择模型</div>
                    <div style={{ maxHeight: '120px', overflowY: 'auto' }}>
                      {modelOptions.map((opt) => {
                        const isSelected = modelOverride === opt.key || (modelOverride === undefined && opt.key === defaultModel?.key)
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            className="cm-item"
                            style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '5px 6px', background: 'transparent', border: 'none', borderRadius: '4px', cursor: 'pointer', textAlign: 'left', color: isSelected ? 'var(--text-1)' : 'var(--text-3)' }}
                            onClick={() => setModelOverride(opt.key)}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                              <span style={{ fontSize: '11.5px', fontWeight: isSelected ? 500 : 400 }}>{opt.model.name}</span>
                              <span style={{ fontSize: '9.5px', color: 'var(--text-4)' }}>{opt.provider.label}</span>
                            </div>
                            {isSelected && <IconCheck size={11} style={{ color: 'var(--brand)' }} />}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="ed-pp-right">
            <button className="ed-pp-cancel" onClick={onClose} disabled={sending}>
              取消
            </button>
            <button
              type="button"
              className="ed-pp-send"
              disabled={sending || chapterLocked}
              title={chapterLocked ? '当前章节正在生成，发送已禁用' : '发送指令'}
              onClick={handleSendClick}
            >
              <IconArrowUp size={12} />
              <span>发送</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )

  return createPortal(node, document.body)
}
