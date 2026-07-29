import { diffChars } from 'diff'
import type {
  BookBibleDraftContent,
  BookBibleDraftEditableContent,
} from './ipc-contract'
import {
  assertSameFoundationVersion,
  parseFoundationContent,
  readWorkshopSection,
  editableWorkshopFieldsFor,
  type WorkshopSectionId,
} from './bookbible-draft-content'

type Field = WorkshopSectionId

export interface FieldDiffStats {
  field: Field
  added: number
  removed: number
}

export interface HarnessResult {
  passed: boolean
  /** 中文短句，UI 直接渲染；passed=true 时省略。 */
  reason?: string
}

/** P2-8 起点；跑过觉得严/松可手调，无 IPC。 */
export const FIELD_MIN_DIFF_CHARS = 50

/**
 * Compute per-field char-level diff stats between two BookBible drafts.
 * Char-level (vs word/line) chosen because Chinese has no whitespace
 * tokenization. Used in two places:
 *   - main IPC handler (server-side harness gate before reaudit)
 *   - renderer ArchitectWorkshop (client-side button enable / inline display)
 * Both ends must agree, hence shared module.
 */
export function computeDiffStats(
  parent: BookBibleDraftContent | BookBibleDraftEditableContent,
  child: BookBibleDraftContent | BookBibleDraftEditableContent,
): FieldDiffStats[] {
  const parsedParent = parseEditableContent(parent)
  const parsedChild = parseEditableContent(child)
  assertSameFoundationVersion(parsedParent, parsedChild)
  return editableWorkshopFieldsFor(parsedParent).map((field) => {
    const p = readWorkshopSection(parsedParent, field)
    const c = readWorkshopSection(parsedChild, field)
    if (p === c) return { field, added: 0, removed: 0 }
    return diffOneField(p, c, field)
  })
}

function parseEditableContent(
  content: BookBibleDraftContent | BookBibleDraftEditableContent,
) {
  if ('schemaVersion' in content && content.schemaVersion === 2) {
    return parseFoundationContent(content)
  }
  return parseFoundationContent({
    storyFrame: content.storyFrame,
    volumeMap: content.volumeMap,
    roles: content.roles,
    bookRules: content.bookRules,
    pendingHooks: content.pendingHooks,
  })
}

/**
 * Harness gate: at least 1 field changed AND single largest field diff
 * (added + removed) ≥ FIELD_MIN_DIFF_CHARS. Prevents "改两个字就重审" gaming
 * while still allowing focused single-field revisions. The reason string
 * is rendered directly in the UI tooltip / inline-stats card.
 */
export function checkHarness(stats: ReadonlyArray<FieldDiffStats>): HarnessResult {
  const changed = stats.filter((s) => s.added + s.removed > 0)
  if (changed.length === 0) {
    return { passed: false, reason: '未修改任何字段' }
  }
  const maxFieldDiff = Math.max(...changed.map((s) => s.added + s.removed))
  if (maxFieldDiff < FIELD_MIN_DIFF_CHARS) {
    return {
      passed: false,
      reason: `单字段最大改动 ${maxFieldDiff} < ${FIELD_MIN_DIFF_CHARS} 字符 (需 ≥ ${FIELD_MIN_DIFF_CHARS})`,
    }
  }
  return { passed: true }
}

function diffOneField(a: string, b: string, field: Field): FieldDiffStats {
  const parts = diffChars(a, b)
  let added = 0
  let removed = 0
  for (const p of parts) {
    if (p.added) added += p.value.length
    else if (p.removed) removed += p.value.length
  }
  return { field, added, removed }
}
