/**
 * Shared fail-closed ordering for AUTO journals by actual application time.
 *
 * Lexical ISO string compare misorders `…05:00:00Z` vs later `…05:00:00.500Z`
 * (`.` < `Z`). Epoch-ms chronology is the source of truth; ties break by
 * journal **id** (CodexAutoJournalStore.list convention), not txId.
 */

export class CodexJournalOrderError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "CodexJournalOrderError";
    this.code = code;
  }
}

export interface JournalAppliedOrderKey {
  readonly appliedAt: string;
  readonly id: string;
}

/**
 * Parse `appliedAt` as a real UTC instant. Rejects empty/whitespace garbage
 * and calendar-overflow strings that Date.parse silently renorms.
 * Returns epoch milliseconds.
 */
export function parseJournalAppliedAtMs(
  appliedAt: unknown,
  field = "appliedAt",
): number {
  if (typeof appliedAt !== "string" || appliedAt.length === 0) {
    throw new CodexJournalOrderError(
      "invalid_appliedAt",
      `${field} must be a non-empty ISO-8601 timestamp string`,
    );
  }
  if (appliedAt.trim() !== appliedAt) {
    throw new CodexJournalOrderError(
      "invalid_appliedAt",
      `${field} must not have leading/trailing whitespace`,
    );
  }
  // Require Zulu ISO shape (optional 1–3 fractional digits).
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(appliedAt)) {
    throw new CodexJournalOrderError(
      "invalid_appliedAt",
      `${field} is not a canonical ISO-8601 UTC timestamp: ${appliedAt}`,
    );
  }
  const ms = Date.parse(appliedAt);
  if (Number.isNaN(ms)) {
    throw new CodexJournalOrderError(
      "invalid_appliedAt",
      `${field} failed Date.parse: ${appliedAt}`,
    );
  }
  // Calendar overflow: e.g. 2026-02-30 renorms to March.
  const canonical = new Date(ms).toISOString();
  const normalized = normalizeIsoUtcForCompare(appliedAt);
  if (normalized !== canonical) {
    throw new CodexJournalOrderError(
      "invalid_appliedAt",
      `${field} is not a real calendar instant (got ${appliedAt}, normalizes to ${canonical})`,
    );
  }
  return ms;
}

function normalizeIsoUtcForCompare(iso: string): string {
  const match = iso.match(
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/,
  );
  if (!match) return iso;
  const frac = (match[2] ?? "").padEnd(3, "0").slice(0, 3);
  return `${match[1]}.${frac}Z`;
}

/**
 * Ascending actual-applied order: earlier first.
 * Compare epoch ms, then journal id (UTF-16 code unit).
 */
export function compareJournalAppliedOrder(
  a: JournalAppliedOrderKey,
  b: JournalAppliedOrderKey,
): number {
  const am = parseJournalAppliedAtMs(a.appliedAt, "appliedAt");
  const bm = parseJournalAppliedAtMs(b.appliedAt, "appliedAt");
  if (am !== bm) return am < bm ? -1 : 1;
  return compareText(a.id, b.id);
}

/**
 * Reverse chronological (undo order): later-applied first.
 * Same keys as ascending comparator.
 */
export function compareJournalReverseAppliedOrder(
  a: JournalAppliedOrderKey,
  b: JournalAppliedOrderKey,
): number {
  return compareJournalAppliedOrder(b, a);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
