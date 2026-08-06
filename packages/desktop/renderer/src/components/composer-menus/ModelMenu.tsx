import type { ReactNode, RefObject } from 'react'
import type { ModelOverrideKey } from '../../../../shared/session'
import type { ComposerModelOption } from '../../utils/model-selection'
import { ModelPicker } from '../model-picker/ModelPicker'
import { AnchoredMenuPortal } from '../overlays/AnchoredMenuPortal'

export interface ModelMenuProps {
  models: ComposerModelOption[]
  selectedKey?: ModelOverrideKey | undefined
  defaultKey?: ModelOverrideKey | undefined
  onSelect: (key: ModelOverrideKey) => void
  /** Close only the host menu (innermost). */
  onDismiss: () => void
  /** Element whose bounds define the menu's viewport position. */
  anchorRef: RefObject<HTMLElement | null>
  /** Popup trigger that receives focus after Escape; defaults to anchorRef. */
  returnFocusRef?: RefObject<HTMLElement | null>
  /** Optional controls that belong to the same popup, rendered above the picker. */
  leadingContent?: ReactNode
  /** Host-specific layout hook on the body-level portal. */
  className?: string
  align?: 'left' | 'right'
  /** Match the positioning anchor's width instead of using the shared fixed width. */
  matchAnchorWidth?: boolean
  width?: number
  /** Width ceiling when matchAnchorWidth is enabled; defaults to width. */
  maxWidth?: number
  maxHeight?: number
  ariaLabel?: string
}

/** Viewport-aware model menu shared by Composer, Ask, Editor, and future hosts. */
export function ModelMenu({
  models,
  selectedKey,
  defaultKey,
  onSelect,
  onDismiss,
  anchorRef,
  returnFocusRef,
  leadingContent,
  className,
  align = 'left',
  matchAnchorWidth = false,
  width = 340,
  maxWidth = width,
  maxHeight = 380,
  ariaLabel = '选择模型',
}: ModelMenuProps) {
  const focusRef = returnFocusRef ?? anchorRef

  return (
    <AnchoredMenuPortal
      open
      anchorRef={anchorRef}
      interactionRef={focusRef}
      align={align}
      matchAnchorWidth={matchAnchorWidth}
      minWidth={matchAnchorWidth ? 1 : width}
      maxWidth={matchAnchorWidth ? maxWidth : width}
      maxHeight={maxHeight}
      className={`model-menu-layer${className ? ` ${className}` : ''}`}
      onRequestClose={(reason) => {
        onDismiss()
        if (reason === 'escape') {
          queueMicrotask(() => focusRef.current?.focus())
        }
      }}
    >
      <div className={`chip-menu chip-menu-${align} composer-model-menu`}>
        {leadingContent}
        <ModelPicker
          embedded
          models={models}
          selectedKey={selectedKey}
          defaultKey={defaultKey}
          open
          onOpenChange={() => {
            /* open owned by the host; dismissal via onDismiss */
          }}
          onDismiss={onDismiss}
          returnFocusRef={focusRef}
          onSelect={onSelect}
          ariaLabel={ariaLabel}
        />
      </div>
    </AnchoredMenuPortal>
  )
}
