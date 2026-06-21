import type { RuntimeState } from "@muses/writing-contracts";

/**
 * HR5 switch. While a book is un-seeded the Writer/Planner role source stays
 * the legacy bookBible.roles prose (deprecate-not-delete). Once the user opens
 * the Codex panel and the book is seeded (codexSeeded=true), S3's Composer
 * stops injecting bookBible.roles and renders Codex character entries instead.
 */
export function shouldUseLegacyRoles(
  state: Pick<RuntimeState, "codexSeeded">,
): boolean {
  return !state.codexSeeded;
}
