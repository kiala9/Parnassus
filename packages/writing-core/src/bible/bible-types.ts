export interface BibleContent {
  readonly storyFrame: string
  readonly volumeMap: string
  readonly roles: string
  readonly bookRules: string
  readonly pendingHooks: string
}

export type BibleField = keyof BibleContent

export const BIBLE_FIELDS: readonly BibleField[] = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
] as const

export interface ToolExecutionResult {
  readonly content: string
  readonly meta: ReadResultMeta
}

export interface ReadResultMeta {
  readonly field: BibleField
  readonly cursorStart: number
  readonly cursorEnd: number
  readonly originalChars: number
  readonly returnedChars: number
  readonly complete: boolean
  readonly nextCursor?: number
}

export interface ToolTrace {
  readonly rounds: ToolTraceRound[]
  readonly reads: ReadRecord[]
  readonly coverage: Partial<Record<BibleField, FieldCoverage>>
  readonly cumulativeCharsRead: number
  readonly errors: ToolTraceError[]
  readonly validations: ValidationResult[]
}

export interface ToolTraceRound {
  readonly index: number
  readonly assistantContentLength: number
  readonly toolCalls: { readonly name: string; readonly id: string; readonly args: unknown }[]
  readonly toolResults: { readonly name: string; readonly ok: boolean; readonly meta?: ReadResultMeta }[]
  readonly finishReason?: string
}

export interface ReadRecord {
  readonly field: BibleField
  readonly cursorStart: number
  readonly cursorEnd: number
  readonly returnedChars: number
  readonly originalChars: number
  readonly complete: boolean
  readonly nextCursor?: number
}

export interface FieldCoverage {
  charsRead: number
  totalChars: number
  pagesRead: number
  totalPages: number
  complete: boolean
}

export interface ToolTraceError {
  readonly round: number
  readonly toolName: string
  readonly error: string
}

export type ValidationResult =
  | { readonly status: 'pass' }
  | { readonly status: 'nudge'; readonly message: string }
  | { readonly status: 'fail'; readonly reason: string }

export interface CoveragePolicy {
  readonly requiredFields?: readonly BibleField[]
  readonly minCoverage?: 'all-pages' | 'any-read' | 'none'
  readonly allowSummaryOnly?: boolean
  readonly maxCumulativeChars?: number
}
