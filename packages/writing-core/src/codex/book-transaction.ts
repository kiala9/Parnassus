/**
 * Reusable book-scoped transaction helpers (P9·SEED E).
 *
 * Codex multi-entry commits MUST use CodexStore.applyBatch (prepare → write →
 * memory, with disk rollback on failure). This module stays as the thin
 * validate-then-apply orchestrator used by non-store steps (e.g. markSeeded).
 */

export type BookTransactionValidateResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string; readonly code?: string };

export type BookTransactionResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string; readonly code?: string };

/**
 * Validate first (zero side effects). On failure, never call apply.
 * Apply errors surface as ok:false — callers that need multi-file rollback
 * must implement it inside apply (see CodexStore.applyBatch).
 */
export function commitBookTransaction<T>(options: {
  readonly validate: () => BookTransactionValidateResult;
  readonly apply: () => T;
}): BookTransactionResult<T> {
  const v = options.validate();
  if (!v.ok) {
    return {
      ok: false,
      error: v.error,
      ...(v.code !== undefined ? { code: v.code } : {}),
    };
  }
  try {
    return { ok: true, value: options.apply() };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      code: "apply_failed",
    };
  }
}
