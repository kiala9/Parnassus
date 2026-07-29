import type { EditableField } from './draft-edit-reducer'
import {
  V1_WORKSHOP_SECTION_ORDER,
  V2_WORKSHOP_SECTION_ORDER,
  type WorkshopSectionId,
} from '../../../../../shared/bookbible-draft-content'

/**
 * Workshop navigation fields. V1 keeps the five legacy text sections while
 * V2 replaces roles/bookRules with the canonical Codex draft section.
 */
export type WorkshopSectionField = Exclude<WorkshopSectionId, 'synopsis'>

export const V1_WORKSHOP_SECTIONS: readonly EditableField[] =
  V1_WORKSHOP_SECTION_ORDER

export const V2_WORKSHOP_SECTIONS: readonly WorkshopSectionField[] =
  V2_WORKSHOP_SECTION_ORDER
