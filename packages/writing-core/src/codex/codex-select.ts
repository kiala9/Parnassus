/**
 * The single reveal-gate. An entry is hidden at `atChapter` if its
 * revealChapter is in the future, or it falls outside its visibilityRange.
 */
export function isCodexRevealed(
  entry: { revealChapter?: number | undefined; visibilityRange?: [number, number] | undefined },
  atChapter: number,
): boolean {
  if (entry.revealChapter != null && entry.revealChapter > atChapter) return false;
  if (entry.visibilityRange != null) {
    const [lo, hi] = entry.visibilityRange;
    if (atChapter < lo || atChapter > hi) return false;
  }
  return true;
}

/**
 * bela-M7: `Beat.codexLinkIds[]` are link ids resolved through
 * `OutlineDocument.codexLinks[linkId].entryId`. `UsedContext.codexEntryIds[]`
 * are already entry ids. Returns a deduped list of entry ids.
 */
export function resolveCodexEntryIds(input: {
  usedContext?: { codexEntryIds?: readonly string[] };
  beats?: ReadonlyArray<{ codexLinkIds?: readonly string[] }>;
  codexLinks?: Record<string, { entryId: string }>;
}): string[] {
  const out = new Set<string>();
  for (const id of input.usedContext?.codexEntryIds ?? []) out.add(id);
  const links = input.codexLinks ?? {};
  for (const beat of input.beats ?? []) {
    for (const linkId of beat.codexLinkIds ?? []) {
      const entryId = links[linkId]?.entryId;
      if (entryId) out.add(entryId);
    }
  }
  return [...out];
}
