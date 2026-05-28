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
  IconSquare,
} from '../icons'
import type { ChatMessageMetadata, ModelOverrideKey, ReasoningEffort } from '../../../../shared/session'
import { McpMenu } from '../composer-menus/McpMenu'
import { ModelMenu } from '../composer-menus/ModelMenu'
import { PermissionsMenu } from '../composer-menus/PermissionsMenu'
import { ReasoningMenu } from '../composer-menus/ReasoningMenu'
import { SkillsMenu } from '../composer-menus/SkillsMenu'
import { SlashMenu } from '../composer-menus/SlashMenu'
import { useProviders } from '../../hooks/use-providers'
import {
  flattenEnabledModels,
  getDefaultModelOption,
  getModelOptionByKey,
  reasoningEffortsForModel,
  reasoningLabel,
} from '../../utils/model-selection'
import { QuoteAttach } from './QuoteAttach'
import { useSettings } from '../../contexts/SettingsContext'
import { ComposerRoutingChip } from './ComposerRoutingChip'

type ChipMenuId = null | 'model' | 'reasoning' | 'permissions' | 'mcp' | 'skills'

interface SlashCommand {
  cat: string
  cmd: string
  desc: string
}

// P5-6 residual: reduce 16 → 1. The dropped 13 placeholder commands
// (expand/rephrase/shorten/critique/rhythm/style/character/structure/
// reasoning/new/search/import/export) are removed entirely (not
// "coming soon" placeholders). /retry + /rewind are dropped because
// MessageActions already exposes both via per-message buttons —
// slash equivalents would duplicate the UI.
const SLASH_COMMANDS: SlashCommand[] = [
  { cat: 'chat', cmd: 'clear', desc: '清空当前会话' },
]

export interface ComposerProps {
  sessionId: string | null
  onSend: (text: string, metadata?: ChatMessageMetadata) => Promise<void>
  /** P5-6 residual: dispatch /clear slash command — blanks session messages. */
  onClearMessages: () => Promise<void>
  sending: boolean
  error: string | null
  onClearError: () => void
  onOpenSettings: () => void
  hasActiveProvider: boolean
  initialAttachments?: { id: string; text: string }[]
  injectedText?: string | null
  onInjectedTextConsumed?: () => void
  composerMetadataRef?: React.RefObject<ChatMessageMetadata | undefined>
}

export function Composer({
  sessionId,
  onSend,
  onClearMessages,
  sending,
  error,
  onClearError,
  onOpenSettings,
  hasActiveProvider,
  initialAttachments = [],
  injectedText,
  onInjectedTextConsumed,
  composerMetadataRef,
}: ComposerProps) {
  const { openSettings } = useSettings()
  const [text, setText] = useState('')
  const [slashIdx, setSlashIdx] = useState(0)
  const [slashOpen, setSlashOpen] = useState(false)
  const [slashCat, setSlashCat] = useState<string>('all')
  const [openMenu, setOpenMenu] = useState<ChipMenuId>(null)
  const [stopping, setStopping] = useState(false)
  const [selectedModelKey, setSelectedModelKey] = useState<ModelOverrideKey | undefined>(undefined)
  const [selectedReasoning, setSelectedReasoning] = useState<ReasoningEffort | undefined>(undefined)
  const [attached, setAttached] = useState(initialAttachments)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const { profiles } = useProviders()

  const slashLiteral = /^\/[a-zA-Z_-]*$/.test(text)
  const query = slashLiteral ? text.slice(1).toLowerCase() : ''
  const matched = useMemo<SlashCommand[]>(
    () => SLASH_COMMANDS.filter((c) => c.cmd.startsWith(query)),
    [query],
  )
  const visibleItems =
    slashCat === 'all' ? matched : matched.filter((c) => c.cat === slashCat)
  const showSlash = slashOpen && slashLiteral && matched.length > 0
  const modelOptions = useMemo(() => flattenEnabledModels(profiles), [profiles])
  const defaultModel = useMemo(() => getDefaultModelOption(profiles), [profiles])
  const selectedModel = useMemo(
    () => getModelOptionByKey(profiles, selectedModelKey) ?? defaultModel,
    [defaultModel, profiles, selectedModelKey],
  )
  const reasoningEfforts = useMemo(
    () => reasoningEffortsForModel(selectedModel),
    [selectedModel],
  )
  const activeModelKey = selectedModel?.key
  const activeModelLabel = selectedModel?.model.name ?? '选择模型'
  const activeReasoningLabel = selectedReasoning
    ? reasoningLabel(selectedReasoning)
    : reasoningEfforts.length > 0
      ? '默认'
      : '无推理'

  useEffect(() => {
    setSlashIdx(0)
  }, [query, slashCat])

  useEffect(() => {
    setSlashOpen(slashLiteral)
  }, [slashLiteral])

  useEffect(() => {
    if (selectedReasoning && !reasoningEfforts.includes(selectedReasoning)) {
      setSelectedReasoning(undefined)
    }
  }, [reasoningEfforts, selectedReasoning])

  useEffect(() => {
    if (typeof injectedText === 'string') {
      setText(injectedText)
      textareaRef.current?.focus()
      onInjectedTextConsumed?.()
    }
  }, [injectedText, onInjectedTextConsumed])

  useEffect(() => {
    if (!sending) setStopping(false)
  }, [sending])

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

  useEffect(() => {
    if (composerMetadataRef) {
      (composerMetadataRef as React.MutableRefObject<ChatMessageMetadata | undefined>).current =
        activeModelKey || selectedReasoning
          ? {
              ...(activeModelKey ? { modelOverride: activeModelKey } : {}),
              ...(selectedReasoning ? { reasoningLevel: selectedReasoning } : {}),
            }
          : undefined
    }
  }, [activeModelKey, selectedReasoning, composerMetadataRef])

  const toggle = (id: Exclude<ChipMenuId, null>) =>
    setOpenMenu((m) => (m === id ? null : id))

  const selectCmd = (cmd: SlashCommand) => {
    setText(`/${cmd.cmd} `)
    setSlashOpen(false)
    setSlashCat('all')
    textareaRef.current?.focus()
  }

  const handleSend = async () => {
    const trimmed = text.trim()
    if (!trimmed || sending || !hasActiveProvider) return
    const saved = trimmed

    // P5-6 residual: detect /clear slash command before normal send.
    // Only the literal '/clear' (trimmed exact match) triggers; other
    // text like '/clear extra' falls through to onSend. No confirm
    // modal — slash commands are deliberate (user typed + Enter).
    if (trimmed === '/clear') {
      setText('')
      setSlashOpen(false)
      try {
        await onClearMessages()
      } catch {
        // restore so user can retry
        setText(saved)
      }
      return
    }

    // Optimistic UX (ChatGPT-style): clear textarea IMMEDIATELY so the text
    // visibly detaches at send. Restore on error so user can retry.
    setText('')
    setSlashOpen(false)
    try {
      const metadata: ChatMessageMetadata | undefined =
        activeModelKey || selectedReasoning
          ? {
              ...(activeModelKey ? { modelOverride: activeModelKey } : {}),
              ...(selectedReasoning ? { reasoningLevel: selectedReasoning } : {}),
            }
          : undefined
      await onSend(saved, metadata)
    } catch {
      // error already surfaced via prop; restore text so user can retry
      setText(saved)
    }
  }

  const handleStop = async () => {
    if (!sessionId) return
    setStopping(true)
    try {
      await window.muses.session.stopChat(sessionId)
    } catch {
      setStopping(false)
    }
  }

  const onTextKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!showSlash) {
      if (e.key === 'Escape' && slashOpen) setSlashOpen(false)
      if (e.key === 'Enter' && !e.shiftKey && !slashOpen) {
        e.preventDefault()
        void handleSend()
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
      {error && (
        <div className="composer-error-banner" role="alert">
          <span className="composer-error-text">{error}</span>
          {error.toLowerCase().includes('no active provider') && (
            <button
              type="button"
              className="composer-error-link"
              onClick={onOpenSettings}
            >
              → 配置 Provider
            </button>
          )}
          <button
            type="button"
            className="composer-error-retry"
            onClick={() => void handleSend()}
            disabled={!text.trim() || sending}
          >
            重试
          </button>
          <button
            type="button"
            className="composer-error-dismiss"
            onClick={onClearError}
            aria-label="dismiss"
          >
            ×
          </button>
        </div>
      )}
      <div className="composer-box">
        <ComposerRoutingChip onOpenSettings={() => openSettings({ page: 'routing' })} />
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
          placeholder={sending ? '思考中...' : '随便问点什么...   按 / 触发命令'}
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onTextKey}
          onBlur={() => {
            window.setTimeout(() => setSlashOpen(false), 120)
          }}
          disabled={sending}
        />
        <div className="composer-actions">
          <button className="composer-attach" aria-label="附加">
            <IconPlus size={13} />
          </button>
          <button
            type="button"
            className={`composer-send composer-send-btn${sending ? ' is-streaming' : ''}`}
            aria-label={sending ? (stopping ? '停止中...' : '停止') : '发送'}
            onClick={() => void (sending ? handleStop() : handleSend())}
            disabled={(!sending && (!text.trim() || !hasActiveProvider)) || stopping}
          >
            {sending ? <IconSquare size={13} /> : <IconArrowUp size={13} />}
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
            <span>{activeModelLabel}</span>
            <IconChevronDown size={11} />
          </button>
          {openMenu === 'model' && (
            <ModelMenu
              models={modelOptions}
              selectedKey={activeModelKey}
              defaultKey={defaultModel?.key}
              onSelect={(key) => {
                setSelectedModelKey(key)
                setOpenMenu(null)
              }}
            />
          )}
        </div>

        <div className="composer-chip-wrap">
          <button
            className={`composer-chip${openMenu === 'reasoning' ? ' composer-chip-open' : ''}`}
            onClick={() => toggle('reasoning')}
            title="推理调度 (reasoning effort)"
          >
            <span>{activeReasoningLabel}</span>
            <IconChevronDown size={11} />
          </button>
          {openMenu === 'reasoning' && (
            <ReasoningMenu
              efforts={reasoningEfforts}
              selected={selectedReasoning}
              onSelect={(effort) => {
                setSelectedReasoning(effort)
                setOpenMenu(null)
              }}
            />
          )}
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
