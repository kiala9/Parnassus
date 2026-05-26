import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SelectionRect } from './EditorSelectionOverlay'
import {
  IconSparkle,
  IconChevronDown,
  IconArrowUp,
  IconQuote,
  IconSettings,
} from '../icons'
import { useEditorPresets } from '../../contexts/PromptsContext'
import { useSettings } from '../../contexts/SettingsContext'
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
}

export function EditorPromptPanel({
  selectedText,
  anchorRect,
  paneRect,
  onClose,
  onOpenSettings,
}: EditorPromptPanelProps) {
  const presets = useEditorPresets()
  const { openSettings } = useSettings()
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [activePreset, setActivePreset] = useState<Prompt | null>(null)
  const [text, setText] = useState('')
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)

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
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setPresetsOpen(false)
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
        <div className="ed-pp-actions">
          <div className="presets-host">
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
          </div>
          <div className="ed-pp-right">
            <button className="ed-pp-cancel" onClick={onClose}>
              取消
            </button>
            <button
              className="ed-pp-send"
              disabled
              title="Prompt 发送将在 P4 启用 · 当前仅 UI 预览"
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
