import { useId, useRef, useState } from 'react'
import { IconChevronDown } from '../icons'
import { ChipMenu, CmItem } from './ChipMenu'
import { AnchoredMenuPortal } from '../overlays/AnchoredMenuPortal'

export interface ChipSelectOption<T extends string> {
  value: T
  label: string
  sub?: string
}

export interface ChipSelectProps<T extends string> {
  value: T
  options: ReadonlyArray<ChipSelectOption<T>>
  onChange: (value: T) => void
  ariaLabel: string
  variant?: 'form' | 'toolbar'
  disabled?: boolean
  align?: 'left' | 'right'
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

/**
 * Reusable dropdown built on ChipMenu / CmItem. Used by:
 *   - NewBookWizard (variant="form"):   题材, 平台
 *   - BeginChapterButton (variant="toolbar"): chapter tag picker
 *
 * Trigger styling differs by variant; menu styling (popup, scroll cap)
 * is shared in .chip-select-menu / .chip-select-menu .chip-menu rules.
 */
export function ChipSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  variant = 'form',
  disabled = false,
  align = 'left',
  open: controlledOpen,
  onOpenChange,
}: ChipSelectProps<T>) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuId = useId()
  const open = controlledOpen ?? uncontrolledOpen
  const setOpen = (next: boolean): void => {
    if (controlledOpen === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }

  const current = options.find((o) => o.value === value)
  const triggerLabel = current?.label ?? value

  return (
    <div className={`chip-select chip-select-${variant}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={menuId}
        className={`chip-select-trigger${open ? ' chip-select-trigger-open' : ''}`}
        onClick={() => {
          if (!disabled) setOpen(!open)
        }}
        disabled={disabled}
      >
        <span className="chip-select-trigger-label">{triggerLabel}</span>
        <IconChevronDown size={11} />
      </button>
      <AnchoredMenuPortal
        open={open}
        anchorRef={triggerRef}
        align={align}
        matchAnchorWidth={variant === 'form'}
        minWidth={variant === 'form' ? 160 : 240}
        maxWidth={variant === 'form' ? 520 : 300}
        maxHeight={380}
        className={`chip-select-menu chip-select-menu-${align}`}
        onRequestClose={(reason) => {
          setOpen(false)
          if (reason === 'escape') {
            queueMicrotask(() => triggerRef.current?.focus())
          }
        }}
      >
        <div id={menuId}>
          <ChipMenu align={align}>
            {options.map((opt) => (
              <CmItem
                key={opt.value}
                label={opt.label}
                {...(opt.sub !== undefined ? { sub: opt.sub } : {})}
                selected={opt.value === value}
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                }}
              />
            ))}
          </ChipMenu>
        </div>
      </AnchoredMenuPortal>
    </div>
  )
}
