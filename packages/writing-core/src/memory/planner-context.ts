import type { RuntimeState } from "@muses/writing-contracts";
import { extractSection, parseRoles, protagonistName } from "./bible.js";

export interface PlannerContextSlots {
  arcFocus?: string;
  protagonistState?: string;
  recentSummaries?: string;
  relevantThreads?: string;
  recyclableHooks?: string;
}

const ACTIVE_HOOK_STATUSES = new Set(["planted", "progressing", "pressured", "near_payoff"]);
const STALE_GAP = 5;

export function buildPlannerContext(state: RuntimeState, chapter: number): PlannerContextSlots {
  const slots: PlannerContextSlots = {};
  const bb = (state as { bookBible?: Partial<RuntimeState["bookBible"]> }).bookBible ?? {};
  const volumeMap = bb.volumeMap ?? "";

  if (volumeMap.trim()) slots.arcFocus = volumeMap.trim();

  const roles = parseRoles(bb.roles ?? "");
  const proto = protagonistName(bb.bookRules ?? "");
  const protoRole = roles.find((role) => role.name === proto) ?? roles.find((role) => role.tier === "major");
  const protoChar = (state.characters ?? []).find((character) =>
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

  const recent = (state.summaries ?? [])
    .filter((summary) => summary.kind === "chapter" && summary.chapter < chapter)
    .sort((a, b) => b.chapter - a.chapter)
    .slice(0, 3);
  if (recent.length) {
    slots.recentSummaries = recent
      .map((summary) => `第${summary.chapter}章：${summary.events}`)
      .join("\n");
  }

  const activeHooks = (state.hooks ?? []).filter((hook) => ACTIVE_HOOK_STATUSES.has(hook.status));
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

  return slots;
}
