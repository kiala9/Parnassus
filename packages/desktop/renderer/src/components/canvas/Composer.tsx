import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import {
  IconArrowUp,
  IconChevronDown,
  IconPlus,
  IconShield,
  IconSparkle,
} from '../icons'
import { McpMenu } from '../composer-menus/McpMenu'
import { ModelMenu } from '../composer-menus/ModelMenu'
import { PermissionsMenu } from '../composer-menus/PermissionsMenu'
import { ReasoningMenu } from '../composer-menus/ReasoningMenu'
import { SkillsMenu } from '../composer-menus/SkillsMenu'
import { SlashMenu } from '../composer-menus/SlashMenu'
import { QuoteAttach } from './QuoteAttach'
import { SLASH_COMMANDS, type SlashCommand } from '../../mock-data'

type ChipMenuId = null | 'model' | 'reasoning' | 'permissions' | 'mcp' | 'skills'

export interface ComposerProps {
  onSend?: (text: string) => void
  disabled?: boolean
  initialAttachments?: { id: string; text: string }[]
}

export function Composer({
  onSend,
  disabled = false,
  initialAttachments = [
    {
      id: 'q1',
      text:
        '杯里的水纹还没平。以物写心——用动作终止代替感受陈述，比显白的心理独白克制得多。',
    },
  ],
}: ComposerProps) {
  const [text, setText] = useState('')
  const [slashIdx, setSlashIdx] = useState(0)
  const [slashOpen, setSlashOpen] = useState(false)
  const [slashCat, setSlashCat] = useState<string>('all')
  const [openMenu, setOpenMenu] = useState<ChipMenuId>(null)
  const [attached, setAttached] = useState(initialAttachments)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const slashLiteral = /^\/[a-zA-Z_-]*$/.test(text)
  const query = slashLiteral ? text.slice(1).toLowerCase() : ''
  const matched = useMemo<SlashCommand[]>(
    () => SLASH_COMMANDS.filter((c) => c.cmd.startsWith(query)),
    [query],
  )
  const visibleItems =
    slashCat === 'all' ? matched : matched.filter((c) => c.cat === slashCat)
  const showSlash = slashOpen && slashLiteral && matched.length > 0

  useEffect(() => {
    setSlashIdx(0)
  }, [query, slashCat])

  useEffect(() => {
    setSlashOpen(slashLiteral)
  }, [slashLiteral])

  useEffect(() => {
    const onClick = (e: globalThis.MouseEvent) => {
      const target = e.target as Element | null
      if (!target?.closest('.composer-chip-wrap')) setOpenMenu(null)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  const toggle = (id: Exclude<ChipMenuId, null>) =>
    setOpenMenu((m) => (m === id ? null : id))

  const selectCmd = (cmd: SlashCommand) => {
    setText(`/${cmd.cmd} `)
    setSlashOpen(false)
    setSlashCat('all')
    textareaRef.current?.focus()
  }

  const handleSend = () => {
    const trimmed = text.trim()
    if (!trimmed || disabled) return
    onSend?.(trimmed)
    setText('')
    setSlashOpen(false)
  }

  const onTextKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!showSlash) {
      if (e.key === 'Escape' && slashOpen) setSlashOpen(false)
      if (e.key === 'Enter' && !e.shiftKey && !slashOpen) {
        e.preventDefault()
        handleSend()
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSlashIdx((i) => Math.min(i + 1, visibleItems.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSlashIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      const item = visibleItems[slashIdx]
      if (item) selectCmd(item)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setSlashOpen(false)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      const item = visibleItems[slashIdx]
      if (item) selectCmd(item)
    }
  }

  return (
    <div className="composer-area">
      <div className="composer-box">
        {showSlash && (
          <SlashMenu
            matched={matched}
            totalMatched={matched.length}
            activeCat={slashCat}
            onPickCat={setSlashCat}
            selectedIdx={slashIdx}
            onSelect={selectCmd}
          />
        )}
        {attached.length > 0 && (
          <div className="composer-attachments">
            {attached.map((q) => (
              <QuoteAttach
                key={q.id}
                text={q.text}
                onRemove={() => setAttached((a) => a.filter((x) => x.id !== q.id))}
              />
            ))}
          </div>
        )}
        <textarea
          ref={textareaRef}
          name="composer-input"
          aria-label="消息编辑器"
          className="composer-input"
          placeholder="随便问点什么...   按 / 触发命令"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onTextKey}
          onBlur={() => {
            window.setTimeout(() => setSlashOpen(false), 120)
          }}
          disabled={disabled}
        />
        <div className="composer-actions">
          <button className="composer-attach" aria-label="附加">
            <IconPlus size={13} />
          </button>
          <button className="composer-send" aria-label="发送" onClick={handleSend}>
            <IconArrowUp size={14} />
          </button>
        </div>
      </div>
      <div className="composer-meta">
        <div className="composer-chip-wrap">
          <button
            className={`composer-chip${openMenu === 'model' ? ' composer-chip-open' : ''}`}
            onClick={() => toggle('model')}
          >
            <span className="composer-chip-icon">
              <IconSparkle size={12} />
            </span>
            <span>DeepSeek V4 Flash Free</span>
            <IconChevronDown size={11} />
          </button>
          {openMenu === 'model' && <ModelMenu />}
        </div>

        <div className="composer-chip-wrap">
          <button
            className={`composer-chip${openMenu === 'reasoning' ? ' composer-chip-open' : ''}`}
            onClick={() => toggle('reasoning')}
            title="推理调度 (reasoning effort)"
          >
            <span>默认</span>
            <IconChevronDown size={11} />
          </button>
          {openMenu === 'reasoning' && <ReasoningMenu />}
        </div>

        <div className="composer-meta-divider" />

        <div className="composer-chip-wrap">
          <button
            className={`composer-chip-mini${openMenu === 'permissions' ? ' composer-chip-open' : ''}`}
            onClick={() => toggle('permissions')}
            title="权限"
          >
            <IconShield size={13} />
          </button>
          {openMenu === 'permissions' && <PermissionsMenu align="right" />}
        </div>

        <div className="composer-chip-wrap">
          <button
            className={`composer-chip-mini composer-chip-mcp${openMenu === 'mcp' ? ' composer-chip-open' : ''}`}
            onClick={() => toggle('mcp')}
            title="MCP"
          >
            <span>MCP</span>
          </button>
          {openMenu === 'mcp' && <McpMenu align="right" />}
        </div>

        <div className="composer-chip-wrap">
          <button
            className={`composer-chip-mini${openMenu === 'skills' ? ' composer-chip-open' : ''}`}
            onClick={() => toggle('skills')}
            title="Skills"
          >
            <IconSparkle size={13} />
          </button>
          {openMenu === 'skills' && <SkillsMenu align="right" />}
        </div>
      </div>
    </div>
  )
}
