/**
 * Build OracleInput from tool / consent args with optional active-book injection.
 */
import { OracleInputSchema, type OracleInput } from '@muses/writing-contracts'

export interface ActiveBookOracleContext {
  readonly id: string
  readonly genre?: string
}

/**
 * Parse tool args into OracleInput. When an active book exists and the
 * proposal omitted bookId, inject summary.bookId (and genre if available).
 * Scratch / no-book remains valid.
 */
export function buildOracleInputFromToolArgs(
  raw: Record<string, unknown>,
  activeBook?: ActiveBookOracleContext | null,
): OracleInput {
  const nested =
    raw.input && typeof raw.input === 'object'
      ? (raw.input as Record<string, unknown>)
      : raw
  const query =
    typeof nested.query === 'string'
      ? nested.query
      : typeof raw.query === 'string'
        ? raw.query
        : '跨平台题材扫描'

  const merged: Record<string, unknown> = {
    ...nested,
    query,
  }

  const omittedBookId =
    merged.bookId === undefined
    || merged.bookId === null
    || merged.bookId === ''
  if (activeBook?.id && omittedBookId) {
    merged.bookId = activeBook.id
    if (
      (merged.genre === undefined || merged.genre === null || merged.genre === '')
      && activeBook.genre
    ) {
      merged.genre = activeBook.genre
    }
  }

  return OracleInputSchema.parse(merged)
}

export function activeBookOracleContextFromSummary(
  summary: { bookId?: string; genre?: string } | null | undefined,
): ActiveBookOracleContext | null {
  if (!summary?.bookId) return null
  return {
    id: summary.bookId,
    ...(summary.genre ? { genre: summary.genre } : {}),
  }
}
