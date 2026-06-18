import type { RuntimeState, CodexEntryInput } from "@muses/writing-contracts";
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
    if (store.get(id)) continue;
    const input: CodexEntryInput = {
      kind: "character",
      id,
      name: c.name,
      aliases: c.aliases,
      tags: c.tags,
      legacyKeys: [`characters/${c.id}`],
      data: { role: c.role, contrastDetail: c.contrastDetail },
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
    if (store.get(id)) continue;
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
      },
    };
    store.upsert(input, "migrated");
    seeded++;
  }

  return { seeded };
}
