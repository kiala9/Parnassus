import { useEffect, useRef, useState } from 'react'
import { IconChevronDown } from '../icons'
import { ChipMenu, CmItem } from './ChipMenu'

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
}: ChipSelectProps<T>) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onClick = (e: globalThis.MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = options.find((o) => o.value === value)
  const triggerLabel = current?.label ?? value

  return (
    <div ref={ref} className={`chip-select chip-select-${variant}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        className={`chip-select-trigger${open ? ' chip-select-trigger-open' : ''}`}
        onClick={() => {
          if (!disabled) setOpen((o) => !o)
        }}
        disabled={disabled}
      >
        <span className="chip-select-trigger-label">{triggerLabel}</span>
        <IconChevronDown size={11} />
      </button>
      {open && (
        <div className={`chip-select-menu chip-select-menu-${align}`}>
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
      )}
    </div>
  )
}
