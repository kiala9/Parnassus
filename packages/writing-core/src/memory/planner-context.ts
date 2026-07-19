import type { CodexEntry, RuntimeState } from "@muses/writing-contracts";
import {
  renderCodexConstraintsForPlanner,
  renderCodexRolesForPlanner,
} from "../codex/codex-render.js";
import { shouldUseLegacyRoles } from "../codex/roles-source.js";
import { isCodexRevealed } from "../codex/codex-select.js";
import { extractSection, parseRoles, protagonistName } from "./bible.js";
import {
  filterNarrativeReadModelForCodexChapter,
  resolveChars,
  resolveHooks,
  resolveSummaries,
  type NarrativeReadModel,
} from "./read-model.js";

export interface PlannerContextSlots {
  arcFocus?: string;
  protagonistState?: string;
  recentSummaries?: string;
  relevantThreads?: string;
  recyclableHooks?: string;
  codexConstraints?: string;
}

const ACTIVE_HOOK_STATUSES = new Set(["planted", "progressing", "pressured", "near_payoff"]);
const STALE_GAP = 5;

export function buildPlannerContext(
  state: RuntimeState,
  chapter: number,
  codex?: readonly CodexEntry[],
  readModel?: NarrativeReadModel,
): PlannerContextSlots {
  const slots: PlannerContextSlots = {};
  const bb = (state as { bookBible?: Partial<RuntimeState["bookBible"]> }).bookBible ?? {};
  const volumeMap = bb.volumeMap ?? "";
  const revealedCodex = (codex ?? []).filter(
    (e) => e.status !== "archived" && isCodexRevealed(e, chapter),
  );
  const effectiveReadModel =
    state.codexSeeded && codex !== undefined && readModel !== undefined
      ? filterNarrativeReadModelForCodexChapter(readModel, codex, chapter)
      : readModel;

  if (volumeMap.trim()) slots.arcFocus = volumeMap.trim();

  const roles = shouldUseLegacyRoles(state)
    ? parseRoles(bb.roles ?? "")
    : renderCodexRolesForPlanner(revealedCodex);
  const proto = protagonistName(bb.bookRules ?? "");
  const protoRole = roles.find((role) => role.name === proto) ?? roles.find((role) => role.tier === "major");
  const characters = resolveChars(effectiveReadModel, state);
  const summaries = resolveSummaries(effectiveReadModel, state);
  const hooks = resolveHooks(effectiveReadModel, state);

  const protoChar = characters.find((character) =>
    character.role === "protagonist"
    || (!!proto && character.name === proto)
    || (!!protoRole && character.name === protoRole.name),
  );
  const protoRoleState = protoRole
    ? extractSection(protoRole.content, "当前现状") ?? protoRole.content
    : undefined;
  const protoParts = [
    protoRoleState,
    protoChar?.currentState,
    protoChar?.currentLocation ? `位置：${protoChar.currentLocation}` : undefined,
  ].filter((part): part is string => !!part);
  if (protoParts.length) slots.protagonistState = protoParts.join("\n");

  const recent = summaries
    .filter((summary) => summary.kind === "chapter" && summary.chapter < chapter)
    .sort((a, b) => b.chapter - a.chapter)
    .slice(0, 3);
  if (recent.length) {
    slots.recentSummaries = recent
      .map((summary) => `第${summary.chapter}章：${summary.events}`)
      .join("\n");
  }

  const activeHooks = hooks.filter((hook) => ACTIVE_HOOK_STATUSES.has(hook.status));
  if (activeHooks.length) {
    slots.relevantThreads = activeHooks
      .map((hook) => `${hook.id}（${hook.status}）：${hook.description}`)
      .join("\n");
  }

  const staleHooks = activeHooks.filter((hook) => chapter - hook.lastAdvancedChapter >= STALE_GAP);
  if (staleHooks.length) {
    slots.recyclableHooks = staleHooks
      .map((hook) => `${hook.id}：${hook.description}`)
      .join("\n");
  }

  const codexConstraints = renderCodexConstraintsForPlanner(revealedCodex);
  if (codexConstraints) slots.codexConstraints = codexConstraints;

  return slots;
}
