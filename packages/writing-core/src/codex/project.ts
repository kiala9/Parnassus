import type {
  Character,
  Hook,
  RuntimeState,
  CodexEntry,
} from "@muses/writing-contracts";

export const CHARACTER_LEGACY_PREFIX = "characters/";
export const HOOK_LEGACY_PREFIX = "hooks/";

/**
 * Resolve the runtime-facing id for a codex entry. Authoritative key is the
 * migration legacyKey (`characters/<id>` / `hooks/<id>` = deltaSliceKeys
 * output) written by seedCodexFromRuntime. Codex-native entries (no migration
 * mapping) fall back to their logical id so the projected record stays unique.
 *
 * Exported as the SINGLE id contract (bela-B2 round-2): projection maps
 * entry->runtimeId and routeDelta maps runtimeId->entry through THIS same
 * function, so any entry projection can surface, routeDelta can also resolve
 * back (incl. codex-native entries without legacyKeys).
 */
export function runtimeIdForEntry(entry: CodexEntry, prefix: string): string {
  const key = entry.legacyKeys.find((k) => k.startsWith(prefix));
  return key ? key.slice(prefix.length) : entry.id;
}

/**
 * Project Codex entries + runtime-dynamic state back into the legacy
 * Character/Hook shapes existing consumers (Composer/Writer/Auditor/
 * reconciler) read. Codex provides identity+depth; `runtime` provides the
 * per-chapter dynamics. Archived entries are dropped.
 *
 * `cheatProgress` is accepted (per spec signature) but not consumed in v1 -
 * reserved for cheat-progress projection in S3.
 */
export function projectCodexToRuntimeState(
  codex: readonly CodexEntry[],
  runtime: Pick<RuntimeState, "characters" | "hooks" | "cheatProgress">,
): { characters: Character[]; hooks: Hook[] } {
  const runtimeCharById = new Map(runtime.characters.map((c) => [c.id, c]));
  const runtimeHookById = new Map(runtime.hooks.map((h) => [h.id, h]));

  const projectedChars = new Map<string, Character>();
  const projectedHooks = new Map<string, Hook>();

  for (const entry of codex) {
    if (entry.status === "archived") continue;

    if (entry.kind === "character") {
      const rid = runtimeIdForEntry(entry, CHARACTER_LEGACY_PREFIX);
      const rt = runtimeCharById.get(rid);
      projectedChars.set(rid, {
        id: rid,
        name: entry.name,
        role: entry.data.role,
        aliases: entry.aliases,
        tags: entry.tags,
        contrastDetail: entry.data.contrastDetail,
        currentLocation: rt?.currentLocation,
        currentState: rt?.currentState,
        knownInfo: rt?.knownInfo ?? [],
        unknownInfo: rt?.unknownInfo ?? [],
      });
    } else if (entry.kind === "hook") {
      const rid = runtimeIdForEntry(entry, HOOK_LEGACY_PREFIX);
      const rt = runtimeHookById.get(rid);
      projectedHooks.set(rid, {
        id: rid,
        description: entry.data.description,
        type: entry.data.type,
        startChapter: entry.data.startChapter,
        expectedPayoff: entry.data.expectedPayoff ?? "",
        payoffTiming: entry.data.payoffTiming ?? "near-term",
        promoted: entry.data.promoted ?? false,
        coreHook: entry.data.coreHook ?? false,
        dependsOn: entry.data.dependsOn ?? [],
        status: rt?.status ?? "planted",
        lastAdvancedChapter: rt?.lastAdvancedChapter ?? entry.data.startChapter,
        notes: rt?.notes,
      });
    }
  }

  const characters: Character[] = [];
  for (const c of runtime.characters) {
    const projected = projectedChars.get(c.id);
    if (!projected) continue;
    characters.push(projected);
    projectedChars.delete(c.id);
  }
  characters.push(...[...projectedChars.values()].sort((a, b) => a.id.localeCompare(b.id)));

  const hooks: Hook[] = [];
  for (const h of runtime.hooks) {
    const projected = projectedHooks.get(h.id);
    if (!projected) continue;
    hooks.push(projected);
    projectedHooks.delete(h.id);
  }
  hooks.push(...[...projectedHooks.values()].sort((a, b) => a.id.localeCompare(b.id)));

  return { characters, hooks };
}
