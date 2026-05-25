import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SelectionRect } from './EditorSelectionOverlay'
import {
  IconSparkle,
  IconChevronDown,
  IconArrowUp,
  IconQuote,
  IconSettings,
} from '../icons'

interface Preset {
  id: string
  label: string
  desc: string
}

interface PresetGroup {
  group: string
  items: Preset[]
}

export const PROMPT_PRESETS: PresetGroup[] = [
  {
    group: '改长改短',
    items: [
      { id: 'expand', label: 'Expand', desc: '扩写，增加细节' },
      { id: 'shorten', label: 'Shorten', desc: '精简文字' },
    ],
  },
  {
    group: '改写 (Rephrase)',
    items: [
      { id: 'r-keep', label: '保留原意', desc: '换个说法但意思不变' },
      { id: 'r-formal', label: '更书面', desc: '提升正式程度' },
      { id: 'r-casual', label: '更口语', desc: '更日常的语气' },
      { id: 'r-tight', label: '更紧凑', desc: '减少冗词，节奏更紧' },
      { id: 'r-lyrical', label: '更抒情', desc: '增加文学性' },
    ],
  },
  {
    group: '自定义',
    items: [
      { id: 'critique', label: '诚实评点', desc: '指出问题，不修改' },
      { id: 'continue', label: '续写一段', desc: '接着这段往下写' },
    ],
  },
]

interface PresetsMenuProps {
  onPick: (p: Preset) => void
  onOpenSettings: () => void
}

function PresetsMenu({ onPick, onOpenSettings }: PresetsMenuProps) {
  return (
    <div className="presets-menu" role="menu">
      <div className="presets-body">
        {PROMPT_PRESETS.map((g, gi) => (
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
                <span className="presets-desc">{p.desc}</span>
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

interface EditorPromptPanelProps {
  selectedText: string
  anchorRect: SelectionRect
  paneRect: DOMRect | null
  onClose: () => void
}

export function EditorPromptPanel({
  selectedText,
  anchorRect,
  paneRect,
  onClose,
}: EditorPromptPanelProps) {
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [activePreset, setActivePreset] = useState<Preset | null>(null)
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
                onPick={(p) => {
                  setActivePreset(p)
                  setPresetsOpen(false)
                }}
                onOpenSettings={() => {
                  setPresetsOpen(false)
                  alert('TODO: Prompt Settings')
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
