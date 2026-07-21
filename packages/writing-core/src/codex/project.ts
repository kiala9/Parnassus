import type {
  Character,
  Hook,
  Secret,
  RuntimeState,
  CodexEntry,
} from "@muses/writing-contracts";

export const CHARACTER_LEGACY_PREFIX = "characters/";
export const HOOK_LEGACY_PREFIX = "hooks/";
export const SECRET_LEGACY_PREFIX = "secrets/";

/**
 * Resolve the runtime-facing id for a codex entry. Authoritative key is the
 * migration legacyKey (`characters/<id>` / `hooks/<id>` = deltaSliceKeys
 * output) written by the P5 migration seed path. Codex-native entries (no
 * migration mapping) fall back to their logical id so the projected record
 * stays unique.
 *
 * Exported as the SINGLE id contract (bela-B2 round-2): projection maps
 * entry->runtimeId through THIS function, so any entry projection can surface
 * (incl. codex-native entries without legacyKeys).
 *
 * The reverse mapping (runtimeId->entry) used to be the other half of this
 * contract, consumed by the retired legacy delta-routing bridge (RETIRE-b T9) —
 * runtime deltas no longer carry Codex-owned buckets — so this is now
 * projection-only.
 */
export function runtimeIdForEntry(entry: CodexEntry, prefix: string): string {
  const key = entry.legacyKeys.find((k) => k.startsWith(prefix));
  return key ? key.slice(prefix.length) : entry.id;
}

/**
 * Project Codex entries + runtime-dynamic state back into the legacy
 * Character/Hook/Secret shapes existing consumers (Composer/Writer/Auditor/
 * reconciler) read. Codex provides migrated identity+dynamic fields; runtime
 * only supplies legacy secret revealChapter fallback for old entries. Archived entries are dropped.
 *
 * `cheatProgress` is accepted (per spec signature) but not consumed in v1 -
 * reserved for cheat-progress projection in S3.
 */
export function projectCodexToRuntimeState(
  codex: readonly CodexEntry[],
  runtime: Pick<RuntimeState, "characters" | "hooks" | "secrets" | "cheatProgress">,
): { characters: Character[]; hooks: Hook[]; secrets: Secret[] } {
  const runtimeSecretById = new Map(runtime.secrets.map((s) => [s.id, s]));

  const projectedChars = new Map<string, Character>();
  const projectedHooks = new Map<string, Hook>();
  const projectedSecrets = new Map<string, Secret>();

  for (const entry of codex) {
    if (entry.status === "archived") continue;

    if (entry.kind === "character") {
      const rid = runtimeIdForEntry(entry, CHARACTER_LEGACY_PREFIX);
      projectedChars.set(rid, {
        id: rid,
        name: entry.name,
        role: entry.data.role,
        aliases: entry.aliases,
        tags: entry.tags,
        contrastDetail: entry.data.contrastDetail,
        currentLocation: entry.data.currentLocation,
        currentState: entry.data.currentState,
        knownInfo: entry.data.knownInfo ?? [],
        unknownInfo: entry.data.unknownInfo ?? [],
      });
    } else if (entry.kind === "hook") {
      const rid = runtimeIdForEntry(entry, HOOK_LEGACY_PREFIX);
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
        status: entry.data.hookStatus ?? "planted",
        lastAdvancedChapter: entry.data.lastAdvancedChapter ?? entry.data.startChapter,
        notes: entry.data.notes,
      });
    } else if (entry.kind === "secret") {
      const rid = runtimeIdForEntry(entry, SECRET_LEGACY_PREFIX);
      const rt = runtimeSecretById.get(rid);
      const revealChapter = entry.data.revealChapter ?? rt?.revealChapter;
      if (revealChapter === undefined) {
        throw new Error(
          `projectCodexToRuntimeState: secret ${entry.id} missing revealChapter (no Codex data.revealChapter, no RuntimeState source) - run seed/backfill first`,
        );
      }
      projectedSecrets.set(rid, {
        id: rid,
        text: entry.data.text,
        kind: entry.data.secretKind,
        revealChapter,
        status: entry.data.status,
        clues: entry.data.clues,
        createdAt: entry.createdAt,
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

  const secrets: Secret[] = [];
  for (const s of runtime.secrets) {
    const projected = projectedSecrets.get(s.id);
    if (!projected) continue;
    secrets.push(projected);
    projectedSecrets.delete(s.id);
  }
  secrets.push(...[...projectedSecrets.values()].sort((a, b) => a.id.localeCompare(b.id)));

  return { characters, hooks, secrets };
}
