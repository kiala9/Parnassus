import type { RefObject } from 'react'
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
}

/** Composer chip-menu entry — shared ModelPicker in embedded mode. */
export function ModelMenu({
  models,
  selectedKey,
  defaultKey,
  onSelect,
  onDismiss,
  returnFocusRef,
}: ModelMenuProps) {
  return (
    <div className="chip-menu chip-menu-left composer-model-menu">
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
