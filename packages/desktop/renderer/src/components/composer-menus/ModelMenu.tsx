import type { ReactNode, RefObject } from 'react'
import type { ModelOverrideKey } from '../../../../shared/session'
import type { ComposerModelOption } from '../../utils/model-selection'
import { ModelPicker } from '../model-picker/ModelPicker'

export interface ModelMenuProps {
  models: ComposerModelOption[]
  selectedKey?: ModelOverrideKey | undefined
  defaultKey?: ModelOverrideKey | undefined
  onSelect: (key: ModelOverrideKey) => void
  /** Close only the Composer chip menu (innermost). */
  onDismiss: () => void
  /** Composer model chip — restored on Escape. */
  returnFocusRef: RefObject<HTMLElement | null>
  /** Optional controls that belong to the same popup, rendered above the picker. */
  leadingContent?: ReactNode
  /** Host-specific layout hook without duplicating the shared menu surface. */
  className?: string
}

/** Composer chip-menu entry — shared ModelPicker in embedded mode. */
export function ModelMenu({
  models,
  selectedKey,
  defaultKey,
  onSelect,
  onDismiss,
  returnFocusRef,
  leadingContent,
  className,
}: ModelMenuProps) {
  return (
    <div
      className={`chip-menu chip-menu-left composer-model-menu${className ? ` ${className}` : ''}`}
    >
      {leadingContent}
      <ModelPicker
        embedded
        models={models}
        selectedKey={selectedKey}
        defaultKey={defaultKey}
        open
        onOpenChange={() => {
          /* open owned by Composer; dismissal via onDismiss */
        }}
        onDismiss={onDismiss}
        returnFocusRef={returnFocusRef}
        onSelect={onSelect}
      />
    </div>
  )
}
