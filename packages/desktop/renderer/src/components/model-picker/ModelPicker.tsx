import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import type { ModelOverrideKey } from '../../../../shared/session'
import {
  type ComposerModelOption,
  modelSubtitle,
} from '../../utils/model-selection'
import { IconChevronDown, IconSearch, IconSparkle, IconX } from '../icons'
import {
  filterModelPickerOptions,
  flattenGroupedOptions,
  groupModelPickerOptions,
  modelIsPartialMetadata,
  type ModelPickerFacet,
} from './filter-model-picker'
import { AnchoredMenuPortal } from '../overlays/AnchoredMenuPortal'

export interface ModelPickerProps {
  models: ComposerModelOption[]
  selectedKey?: ModelOverrideKey | undefined
  defaultKey?: ModelOverrideKey | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (key: ModelOverrideKey) => void
  /** Optional custom trigger; default is a chevron button. Ignored when embedded. */
  trigger?: ReactNode
  /** When true, render panel only (Composer chip-menu slot). */
  embedded?: boolean
  /**
   * Embedded (or nested) dismissal: Escape / post-select close.
   * Prefer this over a no-op `onOpenChange` so parents can close only the
   * innermost menu and restore trigger focus.
   */
  onDismiss?: () => void
  /** Focus target after dismiss (embedded parents pass their chip/button). */
  returnFocusRef?: RefObject<HTMLElement | null>
  ariaLabel?: string
  className?: string
}

const FACETS: { id: ModelPickerFacet; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'reasoning', label: '推理' },
  { id: 'image', label: '图像' },
]

export function ModelPicker({
  models,
  selectedKey,
  defaultKey,
  open,
  onOpenChange,
  onSelect,
  trigger,
  embedded = false,
  onDismiss,
  returnFocusRef,
  ariaLabel = '选择模型',
  className,
}: ModelPickerProps) {
  const listId = useId()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const [query, setQuery] = useState('')
  const [facet, setFacet] = useState<ModelPickerFacet>('all')
  const [highlight, setHighlight] = useState(0)

  const filtered = useMemo(
    () => filterModelPickerOptions(models, query, facet),
    [models, query, facet],
  )
  const groups = useMemo(() => groupModelPickerOptions(filtered), [filtered])
  const flat = useMemo(() => flattenGroupedOptions(groups), [groups])

  const showPanel = embedded || open

  useLayoutEffect(() => {
    if (!showPanel) return
    setQuery('')
    setFacet('all')
    setHighlight(0)
    searchRef.current?.focus()
    // A trigger click may restore focus to the button after this layout effect,
    // especially when switching directly from a sibling dropdown.
    queueMicrotask(() => searchRef.current?.focus())
  }, [showPanel])

  // Embedded menus do not use AnchoredMenuPortal, so they retain their own
  // capture-phase Escape boundary.
  useEffect(() => {
    if (!showPanel || !embedded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
      dismiss()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPanel, onOpenChange, onDismiss, returnFocusRef, embedded])

  useEffect(() => {
    if (highlight >= flat.length) setHighlight(Math.max(0, flat.length - 1))
  }, [flat.length, highlight])

  const restoreFocus = () => {
    queueMicrotask(() => {
      const target = returnFocusRef?.current ?? (!embedded ? triggerRef.current : null)
      target?.focus()
    })
  }

  const dismiss = (restore = true) => {
    if (onDismiss) onDismiss()
    else onOpenChange(false)
    if (restore) restoreFocus()
  }

  const selectAt = (index: number) => {
    const option = flat[index]
    if (!option) return
    onSelect(option.key)
    dismiss()
  }

  const onSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlight((h) => Math.min(Math.max(flat.length - 1, 0), h + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlight((h) => Math.max(0, h - 1))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setHighlight(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setHighlight(Math.max(0, flat.length - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      selectAt(highlight)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      dismiss()
    } else if (e.key === 'Tab') {
      // Leave normally — do not trap focus.
    }
  }

  let flatIndex = -1
  const panel = (
    <div
      className="model-picker-panel"
      role="listbox"
      id={listId}
      aria-label={ariaLabel}
    >
      <div className="model-picker-search">
        <IconSearch size={11} />
        <input
          ref={searchRef}
          type="text"
          autoComplete="off"
          spellCheck={false}
          aria-label="搜索模型"
          placeholder="搜索模型…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setHighlight(0)
          }}
          onKeyDown={onSearchKeyDown}
        />
        {query.length > 0 ? (
          <button
            type="button"
            className="model-picker-search-clear"
            aria-label="清除搜索"
            title="清除搜索"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setQuery('')
              setHighlight(0)
              searchRef.current?.focus()
            }}
          >
            <IconX size={10} />
          </button>
        ) : null}
      </div>
      <div className="model-picker-facets" role="tablist" aria-label="筛选">
        {FACETS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={facet === f.id}
            className={`model-picker-facet${facet === f.id ? ' is-active' : ''}`}
            onClick={() => {
              setFacet(f.id)
              setHighlight(0)
              searchRef.current?.focus()
            }}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="model-picker-body">
        {flat.length === 0 ? (
          <div className="model-picker-empty">
            {query.trim().length > 0 ? '没有匹配的模型' : '暂无可用模型'}
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.providerId} className="model-picker-group">
              <div className="model-picker-group-title">{group.providerLabel}</div>
              {group.models.map((option) => {
                flatIndex += 1
                const index = flatIndex
                const selected = option.key === selectedKey
                const isDefault = option.key === defaultKey
                const partial = modelIsPartialMetadata(option)
                return (
                  <button
                    key={option.key}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={[
                      'model-picker-item',
                      selected ? 'is-selected' : '',
                      index === highlight ? 'is-highlight' : '',
                      partial ? 'is-partial' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onMouseEnter={() => setHighlight(index)}
                    onClick={() => selectAt(index)}
                  >
                    <IconSparkle size={11} />
                    <span className="model-picker-item-main">
                      <span className="model-picker-item-label">{option.model.name}</span>
                      <span className="model-picker-item-sub">{modelSubtitle(option)}</span>
                    </span>
                    <span className="model-picker-item-badges">
                      {selected ? <span className="mp-badge">已选</span> : null}
                      {isDefault ? <span className="mp-badge">当前默认</span> : null}
                      {partial ? <span className="mp-badge mp-badge-warn">部分元数据</span> : null}
                    </span>
                  </button>
                )
              })}
            </div>
          ))
        )}
      </div>
    </div>
  )

  return (
    <div
      ref={rootRef}
      className={`model-picker${embedded ? ' model-picker-embedded' : ''}${className ? ` ${className}` : ''}${open ? ' model-picker-open' : ''}`}
      data-testid="model-picker"
    >
      {!embedded && (
        trigger ? (
          <div className="model-picker-trigger-slot">
            <button
              ref={triggerRef}
              type="button"
              className="model-picker-trigger-proxy"
              aria-label={ariaLabel}
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => onOpenChange(!open)}
            >
              {trigger}
              <IconChevronDown
                size={11}
                className="model-picker-trigger-chevron"
                aria-hidden="true"
              />
            </button>
          </div>
        ) : (
          <button
            ref={triggerRef}
            type="button"
            className="model-picker-trigger"
            aria-label={ariaLabel}
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => onOpenChange(!open)}
          >
            <span className="model-picker-trigger-label">选择模型</span>
            <IconChevronDown
              size={11}
              className="model-picker-trigger-chevron"
              aria-hidden="true"
            />
          </button>
        )
      )}
      {embedded ? panel : (
        <AnchoredMenuPortal
          open={open}
          anchorRef={triggerRef}
          minWidth={280}
          maxWidth={360}
          maxHeight={360}
          onRequestClose={(reason) => dismiss(reason === 'escape')}
          className="model-picker-overlay"
        >
          {panel}
        </AnchoredMenuPortal>
      )}
    </div>
  )
}
