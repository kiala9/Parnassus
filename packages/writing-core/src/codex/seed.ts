import type { Character, CodexEntry, CodexEntryInput, Hook, RuntimeState, Secret } from "@muses/writing-contracts";
import { CodexStore } from "./fs-codex-store.js";

const WORLD_RULE_ID = "codex:world_rule:book-rules";

/**
 * First-open migration: seed the Codex from RuntimeState. Idempotent - entries
 * with an already-present deterministic id are skipped (no version bump), so it
 * is safe to call repeatedly. Does NOT mutate RuntimeState; the pipeline keeps
 * reading the projection. Depth fields (motivation/voice/...) are intentionally
 * left empty for the author to fill. Returns the count of newly-written
 * entries.
 */
export function seedCodexFromRuntime(
  state: RuntimeState,
  store: CodexStore,
): { seeded: number } {
  let seeded = 0;

  for (const c of state.characters) {
    const id = `codex:character:${c.id}`;
    const existing = store.get(id);
    if (existing) {
      if (existing.kind === "character") patchMissingCharacterFields(existing, c, store);
      continue;
    }
    const input: CodexEntryInput = {
      kind: "character",
      id,
      name: c.name,
      aliases: c.aliases,
      tags: c.tags,
      legacyKeys: [`characters/${c.id}`],
      data: {
        role: c.role,
        contrastDetail: c.contrastDetail,
        currentLocation: c.currentLocation,
        currentState: c.currentState,
        knownInfo: c.knownInfo,
        unknownInfo: c.unknownInfo,
      },
    };
    store.upsert(input, "migrated");
    seeded++;
  }

  const bookRules = state.bookBible.bookRules?.trim();
  if (bookRules && !store.get(WORLD_RULE_ID)) {
    const input: CodexEntryInput = {
      kind: "world_rule",
      id: WORLD_RULE_ID,
      name: "Book Rules",
      legacyKeys: ["bookBible/bookRules"],
      data: { ruleType: "general", scope: "universal", constraints: [], raw: bookRules },
    };
    store.upsert(input, "migrated");
    seeded++;
  }

  for (const h of state.hooks) {
    const id = `codex:hook:${h.id}`;
    const existing = store.get(id);
    if (existing) {
      if (existing.kind === "hook") patchMissingHookFields(existing, h, store);
      continue;
    }
    const input: CodexEntryInput = {
      kind: "hook",
      id,
      name: h.description.slice(0, 40) || h.id,
      legacyKeys: [`hooks/${h.id}`],
      data: {
        description: h.description,
        type: h.type,
        startChapter: h.startChapter,
        expectedPayoff: h.expectedPayoff,
        payoffTiming: h.payoffTiming,
        promoted: h.promoted,
        coreHook: h.coreHook,
        dependsOn: h.dependsOn,
        hookStatus: h.status,
        lastAdvancedChapter: h.lastAdvancedChapter,
        notes: h.notes,
      },
    };
    store.upsert(input, "migrated");
    seeded++;
  }

  for (const secret of state.secrets) {
    const id = `codex:secret:${secret.id}`;
    const existing = store.get(id);
    if (existing) {
      if (existing.kind === "secret") patchMissingSecretFields(existing, secret, store);
      continue;
    }
    const input: CodexEntryInput = {
      kind: "secret",
      id,
      name: secret.text.slice(0, 40) || secret.id,
      legacyKeys: [`secrets/${secret.id}`],
      data: {
        text: secret.text,
        secretKind: secret.kind ?? "other",
        status: secret.status,
        revealChapter: secret.revealChapter,
        clues: secret.clues,
      },
    };
    store.upsert(input, "migrated");
    seeded++;
  }

  for (const existing of store.byKind("secret")) {
    if (existing.kind !== "secret") continue;
    if (existing.data.revealChapter !== undefined) continue;
    const runtimeId = legacyRuntimeId(existing, "secrets/");
    const source = state.secrets.find((s) => s.id === runtimeId);
    if (!source) {
      throw new Error(`seedCodexFromRuntime: secret ${existing.id} missing revealChapter, no RuntimeState source`);
    }
  }

  return { seeded };
}

function patchMissingCharacterFields(entry: Extract<CodexEntry, { kind: "character" }>, source: Character, store: CodexStore): void {
  const nextData = { ...entry.data };
  let changed = false;
  if (nextData.currentLocation === undefined && source.currentLocation !== undefined) {
    nextData.currentLocation = source.currentLocation;
    changed = true;
  }
  if (nextData.currentState === undefined && source.currentState !== undefined) {
    nextData.currentState = source.currentState;
    changed = true;
  }
  if (nextData.knownInfo.length === 0 && source.knownInfo.length > 0) {
    nextData.knownInfo = source.knownInfo;
    changed = true;
  }
  if (nextData.unknownInfo.length === 0 && source.unknownInfo.length > 0) {
    nextData.unknownInfo = source.unknownInfo;
    changed = true;
  }
  if (!changed) return;
  store.upsert({ ...entry, data: nextData }, entry.source);
}

function patchMissingHookFields(entry: Extract<CodexEntry, { kind: "hook" }>, source: Hook, store: CodexStore): void {
  const nextData = { ...entry.data };
  let changed = false;
  if (nextData.hookStatus === undefined) {
    nextData.hookStatus = source.status;
    changed = true;
  }
  if (nextData.lastAdvancedChapter === undefined) {
    nextData.lastAdvancedChapter = source.lastAdvancedChapter;
    changed = true;
  }
  if (nextData.notes === undefined && source.notes !== undefined) {
    nextData.notes = source.notes;
    changed = true;
  }
  if (!changed) return;
  store.upsert({ ...entry, data: nextData }, entry.source);
}

function patchMissingSecretFields(entry: Extract<CodexEntry, { kind: "secret" }>, source: Secret, store: CodexStore): void {
  if (entry.data.revealChapter !== undefined) return;
  if (source.revealChapter === undefined) {
    throw new Error(`seedCodexFromRuntime: secret ${entry.id} missing revealChapter, no RuntimeState source`);
  }
  store.upsert({ ...entry, data: { ...entry.data, revealChapter: source.revealChapter } }, entry.source);
}

function legacyRuntimeId(entry: CodexEntry, prefix: string): string {
  const key = entry.legacyKeys.find((legacyKey) => legacyKey.startsWith(prefix));
  return key ? key.slice(prefix.length) : entry.id;
}
