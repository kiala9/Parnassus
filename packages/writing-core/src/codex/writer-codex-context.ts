/**
 * P9 Writer — pure compileWriterCodexContext boundary.
 * Selects revealed Codex into WriterCodexContext with budgeted field-priority
 * drop trace. No filesystem / no pipeline side effects.
 */
import {
  WriterCodexContextSchema,
  type CharacterCodexEntry,
  type CheatCodexEntry,
  type CodexEntry,
  type CodexKind,
  type GlossaryCodexEntry,
  type WriterCodexCharacterSlot,
  type WriterCodexCheatSlot,
  type WriterCodexContext,
  type WriterCodexGlossarySlot,
  type WriterCodexTraceDroppedRecord,
  type WriterCodexTraceRecord,
  type WorldRuleCodexEntry,
} from "@muses/writing-contracts";
import { isCodexRevealed } from "./codex-select.js";

const HARD_CAP = 2000;
const TOKENS_PER_CHAR = 1 / 2.5;

/** Generic spoiler guard — never embeds secret name/body/clues. */
export const GENERIC_SPOILER_GUARD =
  "[防剧透] 勿提前揭示尚未对读者公开的秘密信息";

export interface CompileWriterCodexContextArgs {
  readonly entries: readonly CodexEntry[];
  readonly planText: string;
  readonly atChapter: number;
  /** Full chapter / agent token budget; codex share is min(2000, floor(total/3)). */
  readonly totalBudgetTokens: number;
  /** Outline-linked Codex entry ids (already resolved to entry ids). */
  readonly outlineLinkedEntryIds?: readonly string[];
  /**
   * Live cast / chapter-selected character ids (from Pipeline selectCodexForChapter).
   * Must be honored so in-play allies get deep fields even when the plan text
   * does not re-mention their names.
   */
  readonly selectedEntryIds?: readonly string[];
}

/**
 * Phase -1 optional enrichment perimeter. This deliberately does not preserve
 * a whole canonical entry: only fields whose current schema semantics are
 * reader-facing style/rule material may reach the legacy Writer compiler.
 */
export function projectReaderSafeOptionalWriterCodex(
  entries: readonly CodexEntry[],
): CodexEntry[] {
  const projected: CodexEntry[] = [];
  for (const entry of entries) {
    switch (entry.kind) {
      case "character":
        projected.push({
          ...entry,
          description: undefined,
          notes: undefined,
          legacyKeys: [],
          data: {
            role: entry.data.role,
            ...(entry.data.voice
              ? {
                  voice: {
                    ...(entry.data.voice.catchphrases
                      ? { catchphrases: [...entry.data.voice.catchphrases] }
                      : {}),
                    ...(entry.data.voice.dialectHints
                      ? { dialectHints: [...entry.data.voice.dialectHints] }
                      : {}),
                    ...(entry.data.voice.forbiddenWords
                      ? { forbiddenWords: [...entry.data.voice.forbiddenWords] }
                      : {}),
                    ...(entry.data.voice.sentenceLength
                      ? { sentenceLength: entry.data.voice.sentenceLength }
                      : {}),
                    ...(entry.data.voice.formalityLevel !== undefined
                      ? { formalityLevel: entry.data.voice.formalityLevel }
                      : {}),
                  },
                }
              : {}),
            ...(entry.data.quirkAllowlist
              ? { quirkAllowlist: [...entry.data.quirkAllowlist] }
              : {}),
            ...(entry.data.signatureTics
              ? { signatureTics: [...entry.data.signatureTics] }
              : {}),
            behavioralConstraints: [...(entry.data.behavioralConstraints ?? [])],
            knownInfo: [],
            unknownInfo: [],
          },
        });
        break;
      case "world_rule":
        projected.push({
          ...entry,
          description: undefined,
          notes: undefined,
          legacyKeys: [],
          data: {
            ruleType: entry.data.ruleType,
            scope: entry.data.scope,
            constraints: [...entry.data.constraints],
            ...(entry.data.forbiddenAbilities
              ? { forbiddenAbilities: [...entry.data.forbiddenAbilities] }
              : {}),
          },
        });
        break;
      case "glossary":
        projected.push({
          ...entry,
          description: undefined,
          notes: undefined,
          legacyKeys: [],
          data: { fields: { ...entry.data.fields } },
        });
        break;
      case "secret":
        projected.push({
          ...entry,
          name: "已脱敏秘密",
          aliases: [],
          tags: [],
          description: undefined,
          notes: undefined,
          links: [],
          legacyKeys: [],
          data: {
            text: "",
            secretKind: "other",
            status: entry.data.status,
            clues: [],
            ...(entry.data.revealChapter !== undefined
              ? { revealChapter: entry.data.revealChapter }
              : {}),
            authorApproved: false,
          },
        });
        break;
      case "hook":
      case "cheat":
        // Their current schemas mix present-facing and author/future material.
        // Phase -1 has no field-level disclosure proof, so optional projection
        // omits them instead of weakening their meaning or leaking future data.
        break;
    }
  }
  return projected;
}

/** Budget formula from P9 Writer compiler brief. */
export function computeWriterCodexBudget(totalBudgetTokens: number): number {
  const total = Number.isFinite(totalBudgetTokens)
    ? Math.max(0, Math.floor(totalBudgetTokens))
    : 0;
  return Math.min(HARD_CAP, Math.floor(total / 3));
}

export function compileWriterCodexContext(
  args: CompileWriterCodexContextArgs,
): WriterCodexContext {
  const budgetTokens = computeWriterCodexBudget(args.totalBudgetTokens);
  const atChapter = args.atChapter;
  const planText = args.planText ?? "";
  const outlineLinked = new Set(args.outlineLinkedEntryIds ?? []);
  const selectedIds = new Set(args.selectedEntryIds ?? []);

  const visible = args.entries.filter((e) => isEntryVisible(e, atChapter));

  const selectedChars = selectCharacters(
    visible,
    planText,
    outlineLinked,
    selectedIds,
  );
  const selectedCheats = selectCheats(
    visible,
    planText,
    outlineLinked,
    selectedChars,
  );
  const selectedGlossary = selectGlossary(visible, planText, outlineLinked);

  const hardRules = buildHardRules(
    visible,
    selectedChars,
    selectedCheats,
    atChapter,
    args.entries,
  );

  // Candidate billable units (higher priority kept first).
  const units: BudgetUnit[] = [];

  for (const rule of hardRules) {
    units.push({
      priority: 1000,
      id: rule.sourceId,
      kind: rule.sourceKind,
      field: "hardRules",
      path: rule.path,
      reason: "hard rule",
      tokens: estTokens(rule.text),
      apply: (ctx) => {
        ctx.hardRules.push(rule.text);
      },
    });
  }

  for (const entry of selectedChars) {
    pushCharacterUnits(units, entry);
  }
  for (const entry of selectedCheats) {
    pushCheatUnits(units, entry);
  }
  for (const entry of selectedGlossary) {
    pushGlossaryUnits(units, entry);
  }

  // Deterministic: higher priority first, then id, then path, then field.
  units.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.id !== b.id) return a.id.localeCompare(b.id);
    if (a.path !== b.path) return a.path.localeCompare(b.path);
    return a.field.localeCompare(b.field);
  });

  const draft: MutableContext = {
    hardRules: [],
    selectedCharacters: [],
    cheats: [],
    glossary: [],
  };
  const charSlots = new Map<string, MutableCharacterSlot>();
  const cheatSlots = new Map<string, MutableCheatSlot>();
  const glossarySlots = new Map<string, MutableGlossarySlot>();

  const included: WriterCodexTraceRecord[] = [];
  const dropped: WriterCodexTraceDroppedRecord[] = [];
  const provided = new Set<string>();
  let usedTokens = 0;

  for (const unit of units) {
    // Dependency gate: dependents without a provided entry key never bill.
    if (unit.requires && !provided.has(unit.requires)) {
      dropped.push({
        id: unit.id,
        kind: unit.kind,
        tokens: unit.tokens,
        reason: `missing dependency: ${unit.requires}`,
        path: unit.path,
        field: unit.field,
      });
      continue;
    }

    if (usedTokens + unit.tokens <= budgetTokens) {
      usedTokens += unit.tokens;
      unit.apply(draft, charSlots, cheatSlots, glossarySlots);
      if (unit.provides) provided.add(unit.provides);
      included.push({
        id: unit.id,
        kind: unit.kind,
        tokens: unit.tokens,
        reason: unit.reason,
        path: unit.path,
        field: unit.field,
      });
    } else {
      dropped.push({
        id: unit.id,
        kind: unit.kind,
        tokens: unit.tokens,
        reason: "budget",
        path: unit.path,
        field: unit.field,
      });
    }
  }

  // Materialize maps into arrays (deterministic id order).
  draft.selectedCharacters = [...charSlots.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(finalizeCharacter);
  draft.cheats = [...cheatSlots.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(finalizeCheat);
  draft.glossary = [...glossarySlots.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(finalizeGlossary);

  const result: WriterCodexContext = {
    hardRules: draft.hardRules,
    selectedCharacters: draft.selectedCharacters,
    cheats: draft.cheats,
    glossary: draft.glossary,
    trace: {
      budgetTokens,
      usedTokens,
      included,
      dropped,
    },
  };

  return WriterCodexContextSchema.parse(result);
}

// ── visibility / selection ─────────────────────────────────────────────

function isEntryVisible(entry: CodexEntry, atChapter: number): boolean {
  if (entry.status === "archived") return false;
  if (!isCodexRevealed(entry, atChapter)) return false;
  return true;
}

function planMentions(planText: string, name: string, aliases: readonly string[]): boolean {
  if (!planText) return false;
  if (name && planText.includes(name)) return true;
  return aliases.some((a) => a.length > 0 && planText.includes(a));
}

function selectCharacters(
  visible: readonly CodexEntry[],
  planText: string,
  outlineLinked: ReadonlySet<string>,
  selectedIds: ReadonlySet<string>,
): CharacterCodexEntry[] {
  const out: CharacterCodexEntry[] = [];
  for (const e of visible) {
    if (e.kind !== "character") continue;
    const byRole = e.data.role === "protagonist";
    const byPlan = planMentions(planText, e.name, e.aliases);
    const byOutline = outlineLinked.has(e.id);
    const byCast = selectedIds.has(e.id);
    if (byRole || byPlan || byOutline || byCast) out.push(e);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Cheat OR semantics:
 * - status=active → always include (canonical active cheats)
 * - status=draft → only when plan-mentioned / outline-linked / char-linked
 */
function selectCheats(
  visible: readonly CodexEntry[],
  planText: string,
  outlineLinked: ReadonlySet<string>,
  selectedChars: readonly CharacterCodexEntry[],
): CheatCodexEntry[] {
  const linkedTargets = new Set<string>();
  for (const c of selectedChars) {
    for (const link of c.links) linkedTargets.add(link.targetId);
  }
  const selectedCharIds = new Set(selectedChars.map((c) => c.id));

  const out: CheatCodexEntry[] = [];
  for (const e of visible) {
    if (e.kind !== "cheat") continue;
    if (e.status === "active") {
      out.push(e);
      continue;
    }
    if (e.status !== "draft") continue;
    const byPlan = planMentions(planText, e.name, e.aliases);
    const byOutline = outlineLinked.has(e.id);
    const byLinkFromChar = linkedTargets.has(e.id);
    const byLinkToChar = e.links.some((l) => selectedCharIds.has(l.targetId));
    if (byPlan || byOutline || byLinkFromChar || byLinkToChar) {
      out.push(e);
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function selectGlossary(
  visible: readonly CodexEntry[],
  planText: string,
  outlineLinked: ReadonlySet<string>,
): GlossaryCodexEntry[] {
  const out: GlossaryCodexEntry[] = [];
  for (const e of visible) {
    if (e.kind !== "glossary") continue;
    const byTerm = planMentions(planText, e.name, e.aliases);
    const byOutline = outlineLinked.has(e.id);
    // `fields` keys are schema labels such as "定义" or "说明", not
    // glossary aliases. Matching them pulled unrelated entries whenever a
    // normal plan used those common words. Selection is intentionally exact
    // term/name/alias or an explicit Outline link only.
    if (byTerm || byOutline) out.push(e);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

interface HardRuleRow {
  readonly text: string;
  readonly sourceId: string;
  readonly sourceKind: CodexKind;
  readonly path: string;
}

function buildHardRules(
  visible: readonly CodexEntry[],
  selectedChars: readonly CharacterCodexEntry[],
  selectedCheats: readonly CheatCodexEntry[],
  atChapter: number,
  allEntries: readonly CodexEntry[],
): HardRuleRow[] {
  const rules: HardRuleRow[] = [];

  const worldRules = visible
    .filter((e): e is WorldRuleCodexEntry => e.kind === "world_rule")
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const wr of worldRules) {
    const prefix =
      wr.data.ruleType === "genre_contract"
        ? `[题材·${wr.name}]`
        : `[世界·${wr.name}]`;
    let ci = 0;
    for (const c of wr.data.constraints) {
      if (!c.trim()) continue;
      rules.push({
        text: `${prefix} ${c}`,
        sourceId: wr.id,
        sourceKind: "world_rule",
        path: `hardRules.world_rule.${wr.id}.constraints[${ci}]`,
      });
      ci += 1;
    }
    let fi = 0;
    for (const f of wr.data.forbiddenAbilities ?? []) {
      if (!f.trim()) continue;
      rules.push({
        text: `${prefix} 禁用能力：${f}`,
        sourceId: wr.id,
        sourceKind: "world_rule",
        path: `hardRules.world_rule.${wr.id}.forbiddenAbilities[${fi}]`,
      });
      fi += 1;
    }
    if (
      wr.data.raw?.trim()
      && wr.legacyKeys.some(
        (key) => key === "bookRules" || key === "bookBible/bookRules",
      )
    ) {
      rules.push({
        text: `${prefix} V1 原始规则（完整遵循）：\n${wr.data.raw.trim()}`,
        sourceId: wr.id,
        sourceKind: "world_rule",
        path: `hardRules.world_rule.${wr.id}.raw`,
      });
    }
  }

  for (const ch of selectedChars) {
    let bi = 0;
    for (const bc of ch.data.behavioralConstraints ?? []) {
      if (!bc.trim()) continue;
      rules.push({
        text: `[角色·${ch.name}] 行为硬约束：${bc}`,
        sourceId: ch.id,
        sourceKind: "character",
        path: `hardRules.character.${ch.id}.behavioralConstraints[${bi}]`,
      });
      bi += 1;
    }
    let wi = 0;
    for (const fw of ch.data.voice?.forbiddenWords ?? []) {
      if (!fw.trim()) continue;
      rules.push({
        text: `[角色·${ch.name}] 禁用词：${fw}`,
        sourceId: ch.id,
        sourceKind: "character",
        path: `hardRules.character.${ch.id}.voice.forbiddenWords[${wi}]`,
      });
      wi += 1;
    }
  }

  for (const ch of selectedCheats) {
    let ci = 0;
    for (const c of ch.data.usageConstraints ?? []) {
      if (!c.trim()) continue;
      rules.push({
        text: `[金手指·${ch.name}] 约束：${c}`,
        sourceId: ch.id,
        sourceKind: "cheat",
        path: `hardRules.cheat.${ch.id}.usageConstraints[${ci}]`,
      });
      ci += 1;
    }
    let si = 0;
    for (const s of ch.data.sideEffects ?? []) {
      if (!s.trim()) continue;
      rules.push({
        text: `[金手指·${ch.name}] 副作用：${s}`,
        sourceId: ch.id,
        sourceKind: "cheat",
        path: `hardRules.cheat.${ch.id}.sideEffects[${si}]`,
      });
      si += 1;
    }
  }

  // One generic spoiler guard if any unrevealed secret exists — no name/body/clues.
  const hasUnrevealedSecret = allEntries.some((e) => {
    if (e.kind !== "secret") return false;
    if (e.status === "archived") return false;
    const revealed =
      e.data.status === "revealed" &&
      (e.data.revealChapter == null || e.data.revealChapter <= atChapter) &&
      isCodexRevealed(e, atChapter);
    return !revealed;
  });
  if (hasUnrevealedSecret) {
    rules.push({
      text: GENERIC_SPOILER_GUARD,
      sourceId: "codex:secret:spoiler-guard",
      sourceKind: "secret",
      path: "hardRules.secret.spoiler-guard",
    });
  }

  return rules;
}

/** Safe character state for excerpt; never includes unknownInfo. */
export function buildCharacterExcerpt(entry: CharacterCodexEntry): string | undefined {
  const d = entry.data;
  const parts: string[] = [];
  if (d.contrastDetail?.trim()) parts.push(`反差：${d.contrastDetail.trim()}`);
  if (d.currentLocation?.trim()) parts.push(`位置：${d.currentLocation.trim()}`);
  if (d.currentState?.trim()) parts.push(`状态：${d.currentState.trim()}`);
  if ((d.knownInfo ?? []).length > 0) {
    const known = d.knownInfo.filter((k) => k.trim()).join("、");
    if (known) parts.push(`已知：${known}`);
  }
  if (parts.length === 0) return undefined;
  return parts.join("；");
}

// ── budget units ───────────────────────────────────────────────────────

type MutableCharacterSlot = {
  id: string;
  name: string;
  role?: WriterCodexCharacterSlot["role"];
  motivation?: WriterCodexCharacterSlot["motivation"];
  voice?: WriterCodexCharacterSlot["voice"];
  weaknesses: string[];
  blindSpots: string[];
  quirkAllowlist: string[];
  signatureTics: string[];
  growthCurrentStage?: string;
  growthArc?: WriterCodexCharacterSlot["growthArc"];
  behavioralConstraints: string[];
  legacyRoleContent?: string;
  excerpt?: string;
};

type MutableCheatSlot = {
  id: string;
  name: string;
  definition: CheatCodexEntry["data"];
  constraints: string[];
  sideEffects: string[];
};

type MutableGlossarySlot = {
  id: string;
  name: string;
  fields: Record<string, string>;
};

type MutableContext = {
  hardRules: string[];
  selectedCharacters: WriterCodexCharacterSlot[];
  cheats: WriterCodexCheatSlot[];
  glossary: WriterCodexGlossarySlot[];
};

type ApplyFn = (
  ctx: MutableContext,
  chars: Map<string, MutableCharacterSlot>,
  cheats: Map<string, MutableCheatSlot>,
  glossary: Map<string, MutableGlossarySlot>,
) => void;

interface BudgetUnit {
  priority: number;
  id: string;
  kind: CodexKind;
  field: string;
  path: string;
  reason: string;
  tokens: number;
  /** When included, registers this key for dependents. */
  provides?: string;
  /** Must already be provided (usually identity/definition key). */
  requires?: string;
  apply: ApplyFn;
}

function entryKey(kind: CodexKind, id: string): string {
  return `${kind}:${id}`;
}

function ensureChar(
  map: Map<string, MutableCharacterSlot>,
  entry: CharacterCodexEntry,
): MutableCharacterSlot {
  let slot = map.get(entry.id);
  if (!slot) {
    slot = {
      id: entry.id,
      name: entry.name,
      role: entry.data.role,
      weaknesses: [],
      blindSpots: [],
      quirkAllowlist: [],
      signatureTics: [],
      behavioralConstraints: [],
    };
    map.set(entry.id, slot);
  }
  return slot;
}

function pushCharacterUnits(units: BudgetUnit[], entry: CharacterCodexEntry): void {
  const id = entry.id;
  const d = entry.data;
  const key = entryKey("character", id);

  units.push({
    priority: 900,
    id,
    kind: "character",
    field: "identity",
    path: `selectedCharacters.${id}`,
    reason: "selected character",
    tokens: estTokens(`${entry.name}|${d.role}`),
    provides: key,
    apply: (_ctx, chars) => {
      ensureChar(chars, entry);
    },
  });

  if ((d.behavioralConstraints ?? []).length > 0) {
    const text = d.behavioralConstraints.join("；");
    units.push({
      priority: 880,
      id,
      kind: "character",
      field: "behavioralConstraints",
      path: `selectedCharacters.${id}.behavioralConstraints`,
      reason: "character depth",
      tokens: estTokens(text),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (slot) slot.behavioralConstraints = [...d.behavioralConstraints];
      },
    });
  }

  if (d.legacyRoleContent?.trim()) {
    const legacyRoleContent = d.legacyRoleContent.trim();
    units.push({
      priority: 870,
      id,
      kind: "character",
      field: "legacyRoleContent",
      path: `selectedCharacters.${id}.legacyRoleContent`,
      reason: "migrated V1 role profile",
      tokens: estTokens(legacyRoleContent),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (slot) slot.legacyRoleContent = legacyRoleContent;
      },
    });
  }

  if (d.motivation) {
    const text = `${d.motivation.surface}|${d.motivation.hidden}`;
    units.push({
      priority: 860,
      id,
      kind: "character",
      field: "motivation",
      path: `selectedCharacters.${id}.motivation`,
      reason: "character depth",
      tokens: estTokens(text),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (slot) {
          slot.motivation = {
            surface: d.motivation!.surface,
            hidden: d.motivation!.hidden,
          };
        }
      },
    });
  }

  if (d.voice) {
    units.push({
      priority: 840,
      id,
      kind: "character",
      field: "voice",
      path: `selectedCharacters.${id}.voice`,
      reason: "character depth",
      tokens: estTokens(JSON.stringify(d.voice)),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (slot) slot.voice = { ...d.voice! };
      },
    });
  }

  if ((d.weaknesses ?? []).length > 0) {
    units.push({
      priority: 820,
      id,
      kind: "character",
      field: "weaknesses",
      path: `selectedCharacters.${id}.weaknesses`,
      reason: "character depth",
      tokens: estTokens(d.weaknesses!.join("、")),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (slot) slot.weaknesses = [...d.weaknesses!];
      },
    });
  }

  if ((d.blindSpots ?? []).length > 0) {
    units.push({
      priority: 810,
      id,
      kind: "character",
      field: "blindSpots",
      path: `selectedCharacters.${id}.blindSpots`,
      reason: "character depth",
      tokens: estTokens(d.blindSpots!.join("、")),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (slot) slot.blindSpots = [...d.blindSpots!];
      },
    });
  }

  if ((d.signatureTics ?? []).length > 0) {
    units.push({
      priority: 800,
      id,
      kind: "character",
      field: "signatureTics",
      path: `selectedCharacters.${id}.signatureTics`,
      reason: "character depth",
      tokens: estTokens(d.signatureTics!.join("、")),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (slot) slot.signatureTics = [...d.signatureTics!];
      },
    });
  }

  if ((d.quirkAllowlist ?? []).length > 0) {
    units.push({
      priority: 790,
      id,
      kind: "character",
      field: "quirkAllowlist",
      path: `selectedCharacters.${id}.quirkAllowlist`,
      reason: "character depth",
      tokens: estTokens(d.quirkAllowlist!.join("、")),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (slot) slot.quirkAllowlist = [...d.quirkAllowlist!];
      },
    });
  }

  if (d.growthArc) {
    units.push({
      priority: 780,
      id,
      kind: "character",
      field: "growthArc",
      path: `selectedCharacters.${id}.growthArc`,
      reason: "character depth",
      tokens: estTokens(JSON.stringify(d.growthArc)),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (!slot) return;
        slot.growthArc = {
          initialFlaw: d.growthArc!.initialFlaw,
          currentStage: d.growthArc!.currentStage,
          milestoneChapters: [...d.growthArc!.milestoneChapters],
        };
        slot.growthCurrentStage = d.growthArc!.currentStage;
      },
    });
  }

  const excerpt = buildCharacterExcerpt(entry);
  if (excerpt) {
    units.push({
      priority: 760,
      id,
      kind: "character",
      field: "excerpt",
      path: `selectedCharacters.${id}.excerpt`,
      reason: "character safe state excerpt",
      tokens: estTokens(excerpt),
      requires: key,
      apply: (_ctx, chars) => {
        const slot = chars.get(id);
        if (slot) slot.excerpt = excerpt;
      },
    });
  }
  // deliberately omit unknownInfo
}

function pushCheatUnits(units: BudgetUnit[], entry: CheatCodexEntry): void {
  const id = entry.id;
  const d = entry.data;
  const key = entryKey("cheat", id);

  // Base definition bills only identity + abilities (+ optional progress fields).
  // usageConstraints/sideEffects start empty and are filled only by their units.
  const baseDefinitionPayload: Record<string, unknown> = {
    name: entry.name,
    cheatType: d.cheatType,
    maxLevel: d.maxLevel,
    abilities: d.abilities,
  };
  if (d.currentLevel !== undefined) baseDefinitionPayload.currentLevel = d.currentLevel;
  if (d.progress !== undefined) baseDefinitionPayload.progress = d.progress;

  units.push({
    priority: 700,
    id,
    kind: "cheat",
    field: "definition",
    path: `cheats.${id}`,
    reason: "selected cheat",
    tokens: estTokens(JSON.stringify(baseDefinitionPayload)),
    provides: key,
    apply: (_ctx, _c, cheats) => {
      if (!cheats.has(id)) {
        cheats.set(id, {
          id,
          name: entry.name,
          definition: {
            cheatType: d.cheatType,
            maxLevel: d.maxLevel,
            abilities: [...d.abilities],
            usageConstraints: [],
            ...(d.currentLevel !== undefined ? { currentLevel: d.currentLevel } : {}),
            ...(d.progress !== undefined ? { progress: d.progress } : {}),
          },
          constraints: [],
          sideEffects: [],
        });
      }
    },
  });

  if (d.usageConstraints.length > 0) {
    units.push({
      priority: 690,
      id,
      kind: "cheat",
      field: "constraints",
      path: `cheats.${id}.constraints`,
      reason: "cheat constraints",
      tokens: estTokens(d.usageConstraints.join("；")),
      requires: key,
      apply: (_ctx, _c, cheats) => {
        const slot = cheats.get(id);
        if (!slot) return;
        slot.constraints = [...d.usageConstraints];
        slot.definition = {
          ...slot.definition,
          usageConstraints: [...d.usageConstraints],
        };
      },
    });
  }

  if ((d.sideEffects ?? []).length > 0) {
    units.push({
      priority: 680,
      id,
      kind: "cheat",
      field: "sideEffects",
      path: `cheats.${id}.sideEffects`,
      reason: "cheat side effects",
      tokens: estTokens((d.sideEffects ?? []).join("；")),
      requires: key,
      apply: (_ctx, _c, cheats) => {
        const slot = cheats.get(id);
        if (!slot) return;
        const effects = [...(d.sideEffects ?? [])];
        slot.sideEffects = effects;
        slot.definition = {
          ...slot.definition,
          sideEffects: effects,
        };
      },
    });
  }
}

function pushGlossaryUnits(units: BudgetUnit[], entry: GlossaryCodexEntry): void {
  const id = entry.id;
  const fields = entry.data.fields;
  const keys = Object.keys(fields).sort();
  const key = entryKey("glossary", id);

  units.push({
    priority: 600,
    id,
    kind: "glossary",
    field: "identity",
    path: `glossary.${id}`,
    reason: "selected glossary",
    tokens: estTokens(entry.name),
    provides: key,
    apply: (_ctx, _c, _ch, glossary) => {
      if (!glossary.has(id)) {
        glossary.set(id, { id, name: entry.name, fields: {} });
      }
    },
  });

  for (const fieldKey of keys) {
    const value = fields[fieldKey] ?? "";
    units.push({
      priority: 580,
      id,
      kind: "glossary",
      field: `fields.${fieldKey}`,
      path: `glossary.${id}.fields.${fieldKey}`,
      reason: "glossary field",
      tokens: estTokens(`${fieldKey}:${value}`),
      requires: key,
      apply: (_ctx, _c, _ch, glossary) => {
        const slot = glossary.get(id);
        if (slot) slot.fields[fieldKey] = value;
      },
    });
  }
}

function finalizeCharacter(s: MutableCharacterSlot): WriterCodexCharacterSlot {
  return {
    id: s.id,
    name: s.name,
    ...(s.role !== undefined ? { role: s.role } : {}),
    ...(s.motivation !== undefined ? { motivation: s.motivation } : {}),
    ...(s.voice !== undefined ? { voice: s.voice } : {}),
    weaknesses: s.weaknesses,
    blindSpots: s.blindSpots,
    quirkAllowlist: s.quirkAllowlist,
    signatureTics: s.signatureTics,
    ...(s.growthCurrentStage !== undefined
      ? { growthCurrentStage: s.growthCurrentStage }
      : {}),
    ...(s.growthArc !== undefined ? { growthArc: s.growthArc } : {}),
    behavioralConstraints: s.behavioralConstraints,
    ...(s.legacyRoleContent !== undefined
      ? { legacyRoleContent: s.legacyRoleContent }
      : {}),
    ...(s.excerpt !== undefined ? { excerpt: s.excerpt } : {}),
  };
}

function finalizeCheat(s: MutableCheatSlot): WriterCodexCheatSlot {
  return {
    id: s.id,
    name: s.name,
    definition: s.definition,
    constraints: s.constraints,
    sideEffects: s.sideEffects,
  };
}

function finalizeGlossary(s: MutableGlossarySlot): WriterCodexGlossarySlot {
  return {
    id: s.id,
    name: s.name,
    fields: s.fields,
  };
}

function estTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length * TOKENS_PER_CHAR));
}
