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
import type {
  ChatMessageMetadata,
  EditorAttach,
  ModelOverrideKey,
  ReasoningEffort,
} from '../../../../shared/session'
import { McpMenu } from '../composer-menus/McpMenu'
import { ModelMenu } from '../composer-menus/ModelMenu'
import { PermissionsMenu } from '../composer-menus/PermissionsMenu'
import { ReasoningMenu } from '../composer-menus/ReasoningMenu'
import { SkillsMenu } from '../composer-menus/SkillsMenu'
import { SlashMenu } from '../composer-menus/SlashMenu'
import { useProviders } from '../../hooks/use-providers'
import { useRoutingConfig } from '../../hooks/use-routing-config'
import {
  flattenEnabledModels,
  getDefaultModelOption,
  getModelOptionByKey,
  modelKey,
  reasoningEffortsForModel,
  reasoningLabel,
} from '../../utils/model-selection'
import { QuoteAttach } from './QuoteAttach'

type ChipMenuId = null | 'model' | 'reasoning' | 'permissions' | 'mcp' | 'skills'

interface SlashCommand {
  cat: string
  cmd: string
  desc: string
}

type QuoteAttachment = { id: string; text: string }
type ComposerAttachment = QuoteAttachment | (QuoteAttachment & EditorAttach)

function isEditorAttachment(a: ComposerAttachment): a is QuoteAttachment & EditorAttach {
  return 'kind' in a && a.kind === 'editor'
}

function toEditorAttach(a: QuoteAttachment & EditorAttach): EditorAttach {
  return {
    kind: 'editor',
    selection: a.selection,
    context: a.context,
    bookId: a.bookId,
    chapter: a.chapter,
    ...(a.range ? { range: a.range } : {}),
    ...(a.promptLabel ? { promptLabel: a.promptLabel } : {}),
  }
}

// Keep only functional commands. The dropped placeholder commands
// (expand/rephrase/shorten/critique/rhythm/style/character/structure/
// reasoning/new/search/import/export) are removed entirely (not
// "coming soon" placeholders). /retry + /rewind are dropped because
// MessageActions already exposes both via per-message buttons —
// slash equivalents would duplicate the UI.
const SLASH_COMMANDS: SlashCommand[] = [
  { cat: 'chat', cmd: 'clear', desc: '清空当前会话' },
  { cat: 'chat', cmd: 'grill', desc: '立项访谈 · 逐题抽取八个设定锚点' },
  { cat: 'analyze', cmd: '扫榜', desc: '市场神谕 · 扫榜 / 对标' },
  { cat: 'analyze', cmd: 'oracle', desc: '市场神谕（兼容命令）' },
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
  initialAttachments?: QuoteAttachment[]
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
  const [text, setText] = useState('')
  const [slashIdx, setSlashIdx] = useState(0)
  const [slashOpen, setSlashOpen] = useState(false)
  const [slashCat, setSlashCat] = useState<string>('all')
  const [openMenu, setOpenMenu] = useState<ChipMenuId>(null)
  const [stopping, setStopping] = useState(false)
  const [selectedModelKey, setSelectedModelKey] = useState<ModelOverrideKey | undefined>(undefined)
  const [selectedReasoning, setSelectedReasoning] = useState<ReasoningEffort | undefined>(undefined)
  const [attached, setAttached] = useState<ComposerAttachment[]>(initialAttachments)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const modelChipRef = useRef<HTMLButtonElement | null>(null)
  const { profiles } = useProviders()
  const { config: routingConfig, save: saveRouting } = useRoutingConfig()

  useEffect(() => {
    const handleAddAttach = (e: Event) => {
      const customEvent = e as CustomEvent<EditorAttach>
      const detail = customEvent.detail
      if (!detail) return
      
      const newAttach: ComposerAttachment = {
        id: 'editor-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9),
        text: `来自编辑器·第 ${String(detail.chapter).padStart(4, '0')} 章选段`,
        kind: 'editor',
        selection: detail.selection,
        context: detail.context,
        bookId: detail.bookId,
        chapter: detail.chapter,
        range: detail.range,
        promptLabel: detail.promptLabel,
      }
      
      setAttached((a) => {
        const exists = a.some((x) => isEditorAttachment(x) && x.selection === detail.selection)
        if (exists) return a
        return [...a, newAttach]
      })
    }
    
    window.addEventListener('add-editor-attachment', handleAddAttach)
    return () => {
      window.removeEventListener('add-editor-attachment', handleAddAttach)
    }
  }, [])

  // Allow Chinese slash cmds (e.g. /扫榜) and Latin.
  const slashLiteral = /^\/[\w\u4e00-\u9fff-]*$/u.test(text)
  const query = slashLiteral ? text.slice(1).toLowerCase() : ''
  const matched = useMemo<SlashCommand[]>(
    () => SLASH_COMMANDS.filter((c) => c.cmd.startsWith(query)),
    [query],
  )
  const visibleItems =
    slashCat === 'all' ? matched : matched.filter((c) => c.cat === slashCat)
  const showSlash = slashOpen && slashLiteral && matched.length > 0
  const modelOptions = useMemo(() => flattenEnabledModels(profiles), [profiles])
  const defaultModel = useMemo(() => {
    const d = routingConfig?.defaults
    const fromRouting = d ? getModelOptionByKey(profiles, modelKey(d.provider, d.model)) : null
    return fromRouting ?? getDefaultModelOption(profiles)
  }, [profiles, routingConfig])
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
  // No explicit pick + a reasoning-capable model = "自动": the backend auto-enables
  // thinking at the model's lowest meaningful level. Non-reasoning models stay 无推理.
  const activeReasoningLabel = selectedReasoning
    ? reasoningLabel(selectedReasoning)
    : reasoningEfforts.length > 0
      ? '自动'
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
      const editorAttaches = attached
        .filter(isEditorAttachment)
        .map(toEditorAttach)
      ;(composerMetadataRef as React.MutableRefObject<ChatMessageMetadata | undefined>).current =
        activeModelKey || selectedReasoning || editorAttaches.length > 0
          ? {
              ...(activeModelKey ? { modelOverride: activeModelKey } : {}),
              ...(selectedReasoning ? { reasoningLevel: selectedReasoning } : {}),
              ...(editorAttaches.length > 0 ? { attachments: editorAttaches } : {}),
            }
          : undefined
    }
  }, [activeModelKey, selectedReasoning, attached, composerMetadataRef])

  const toggle = (id: Exclude<ChipMenuId, null>) =>
    setOpenMenu((m) => (m === id ? null : id))

  const selectCmd = (cmd: SlashCommand) => {
    setText(`/${cmd.cmd} `)
    setSlashOpen(false)
    setSlashCat('all')
    textareaRef.current?.focus()
  }

  /** Session-backed Oracle entry shared by slash + SkillsMenu (#98946 B). */
  const runOracleEntry = async (trigger: string) => {
    // Canonical order via shared flow: parse → ensure → run (no pre-ensure, #102986).
    const { runOracleFromSkill } = await import('../../oracle/run-oracle-flow')
    const api = {
      parseSlash: (line: string) => window.muses!.oracle.parseSlash({ line }),
      consentPreview: (input: import('@muses/writing-contracts').OracleInput) =>
        window.muses!.oracle.consentPreview(input),
      runInSession: (payload: {
        sessionId: string
        input: import('@muses/writing-contracts').OracleInput
        userText: string
      }) => window.muses!.oracle.runInSession(payload),
      createScratch: (title?: string) => window.muses!.session.createScratch(title),
    }
    return runOracleFromSkill(trigger, api, sessionId)
  }

  const handleSend = async () => {
    const trimmed = text.trim()
    if (!trimmed || sending || !hasActiveProvider) return
    const saved = trimmed

    if (trimmed === '/clear') {
      setText('')
      setSlashOpen(false)
      try {
        await onClearMessages()
      } catch {
        setText(saved)
      }
      return
    }

    // P9 2B: /oracle · /扫榜 → session-backed consent (creates scratch if needed).
    if (/^\/(oracle|扫榜)(\s|$)/u.test(trimmed)) {
      setText('')
      setSlashOpen(false)
      try {
        await runOracleEntry(trimmed)
      } catch (e) {
        setText(saved)
        console.error('[composer] oracle flow failed', e)
      }
      return
    }

    setText('')
    setSlashOpen(false)
    try {
      const editorAttaches = attached
        .filter(isEditorAttachment)
        .map(toEditorAttach)
      const metadata: ChatMessageMetadata | undefined =
        activeModelKey || selectedReasoning || editorAttaches.length > 0
          ? {
              ...(activeModelKey ? { modelOverride: activeModelKey } : {}),
              ...(selectedReasoning ? { reasoningLevel: selectedReasoning } : {}),
              ...(editorAttaches.length > 0 ? { attachments: editorAttaches } : {}),
            }
          : undefined
      await onSend(saved, metadata)
      setAttached([])
    } catch {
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
    // Enter confirms the active candidate in CJK IMEs. Treating it as the
    // composer shortcut prevents the composition from ever reaching onChange,
    // which makes the textarea appear unable to accept input. Chromium may
    // report composition either explicitly or through the legacy keyCode 229.
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return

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
            ref={modelChipRef}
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
              onDismiss={() => setOpenMenu(null)}
              returnFocusRef={modelChipRef}
              onSelect={(key) => {
                setSelectedModelKey(key)
                setOpenMenu(null)
                // Unify (B): the composer model IS the routing default — write it through so
                // the routing overlay center + agent inheritance follow this selection.
                const opt = getModelOptionByKey(profiles, key)
                if (opt && routingConfig) {
                  void saveRouting({
                    ...routingConfig,
                    defaults: {
                      ...routingConfig.defaults,
                      provider: opt.provider.id,
                      model: opt.model.slug,
                    },
                  })
                }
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
          {openMenu === 'skills' && (
            <SkillsMenu
              align="right"
              onRunOracle={(trigger) => {
                setOpenMenu(null)
                void runOracleEntry(trigger).catch((e) => {
                  console.error('[composer] oracle skill failed', e)
                })
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
