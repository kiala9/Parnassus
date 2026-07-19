/**
 * P9·ARCHITECT-a — final validation for Foundation V2 drafts after complete parse.
 * Throws Error with multi-line, explicit diagnostics (fail closed).
 */
import type {
  ArchitectCodexEntries,
  ArchitectCodexEntryInput,
  StoryFrameDocumentV2,
} from "@muses/writing-contracts";
import { isCompleteStoryFrameDocument } from "@muses/writing-contracts";

export interface ArchitectV2ValidationInput {
  readonly storyFrameDocument: StoryFrameDocumentV2;
  readonly codexEntries: ArchitectCodexEntries;
}

const MAJOR_ROLES = new Set(["protagonist", "antagonist", "ally"] as const);

/**
 * Exactly seven depth layers for major cast (protagonist / antagonist / ally):
 * motivation, voice, weaknesses, blindSpots, quirkAllowlist, signatureTics, growthArc.
 * contrastDetail + behavioralConstraints are **additional hard requirements**.
 */
export const MAJOR_SEVEN_DEPTH_LAYERS = [
  "motivation",
  "voice",
  "weaknesses",
  "blindSpots",
  "quirkAllowlist",
  "signatureTics",
  "growthArc",
] as const;

export class ArchitectValidationError extends Error {
  readonly code = "architect_v2_validation" as const;
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Architect V2 validation failed:\n- ${issues.join("\n- ")}`);
    this.name = "ArchitectValidationError";
    this.issues = issues;
  }
}

function entryIds(entries: ArchitectCodexEntries): Set<string> {
  return new Set(entries.map((e) => e.id));
}

function checkMajorDepth(
  entry: Extract<ArchitectCodexEntryInput, { kind: "character" }>,
  issues: string[],
): void {
  const d = entry.data;
  const role = d.role;
  if (!MAJOR_ROLES.has(role as "protagonist" | "antagonist" | "ally")) return;

  const prefix = `character ${entry.id} (${role})`;

  // --- seven layers ---
  if (!d.motivation?.surface?.trim() || !d.motivation?.hidden?.trim()) {
    issues.push(`${prefix}: missing depth layer motivation.surface/hidden`);
  }
  const hasVoice = d.voice !== undefined && (
    d.voice.sentenceLength !== undefined
    || d.voice.formalityLevel !== undefined
    || (d.voice.catchphrases?.some((value) => value.trim().length > 0) ?? false)
    || (d.voice.dialectHints?.some((value) => value.trim().length > 0) ?? false)
    || (d.voice.forbiddenWords?.some((value) => value.trim().length > 0) ?? false)
  );
  if (!hasVoice) {
    issues.push(`${prefix}: missing depth layer voice`);
  }
  if (!d.weaknesses?.some((value) => value.trim().length > 0)) {
    issues.push(`${prefix}: missing depth layer weaknesses (need ≥1)`);
  }
  if (!d.blindSpots?.some((value) => value.trim().length > 0)) {
    issues.push(`${prefix}: missing depth layer blindSpots (need ≥1)`);
  }
  if (!d.quirkAllowlist?.some((value) => value.trim().length > 0)) {
    issues.push(`${prefix}: missing depth layer quirkAllowlist (need ≥1)`);
  }
  if (!d.signatureTics?.some((value) => value.trim().length > 0)) {
    issues.push(`${prefix}: missing depth layer signatureTics (need ≥1)`);
  }
  if (!d.growthArc?.initialFlaw?.trim() || !d.growthArc?.currentStage?.trim()) {
    issues.push(`${prefix}: missing depth layer growthArc.initialFlaw/currentStage`);
  }

  // --- additional hard requirements (not counted in the seven) ---
  if (!d.contrastDetail || d.contrastDetail.trim().length === 0) {
    issues.push(`${prefix}: missing hard field contrastDetail`);
  }
  if (!d.behavioralConstraints?.some((value) => value.trim().length > 0)) {
    issues.push(
      `${prefix}: missing hard field behavioralConstraints (need ≥1 hard lock)`,
    );
  }
}

/**
 * Full V2 foundation integrity check after sections are completely parsed.
 */
export function validateArchitectFoundationV2(
  input: ArchitectV2ValidationInput,
): void {
  const issues: string[] = [];
  const { storyFrameDocument, codexEntries } = input;

  if (!isCompleteStoryFrameDocument(storyFrameDocument)) {
    issues.push("story_frame document is incomplete (expected full four cards)");
  }

  const seen = new Set<string>();
  for (const entry of codexEntries) {
    if (!entry.id.trim() || entry.id !== entry.id.trim()) {
      issues.push(`codex entry id must be stable non-blank canonical text: ${JSON.stringify(entry.id)}`);
    }
    if (!entry.name.trim() || entry.name !== entry.name.trim()) {
      issues.push(`codex entry ${JSON.stringify(entry.id)} name must be non-blank canonical text`);
    }
    if (seen.has(entry.id)) {
      issues.push(`duplicate codex entry id: ${entry.id}`);
    }
    seen.add(entry.id);
  }
  const ids = entryIds(codexEntries);

  for (const entry of codexEntries) {
    for (const link of entry.links ?? []) {
      if (!ids.has(link.targetId)) {
        issues.push(
          `entry ${entry.id} links to missing targetId ${link.targetId}`,
        );
      }
    }
  }

  if (isCompleteStoryFrameDocument(storyFrameDocument)) {
    const conflict = storyFrameDocument.cards.find((c) => c.id === "conflict_stakes");
    if (conflict && conflict.id === "conflict_stakes") {
      const protag = codexEntries.find((e) => e.id === conflict.protagonistEntryId);
      if (!protag) {
        issues.push(
          `story_frame conflict_stakes.protagonistEntryId not found in codex_entries: ${conflict.protagonistEntryId}`,
        );
      } else if (protag.kind !== "character") {
        issues.push(
          `story_frame conflict_stakes.protagonistEntryId must be kind=character (got ${protag.kind}): ${conflict.protagonistEntryId}`,
        );
      } else if (protag.data.role !== "protagonist") {
        issues.push(
          `story_frame conflict_stakes.protagonistEntryId must have role=protagonist (got ${protag.data.role}): ${conflict.protagonistEntryId}`,
        );
      }
      if (conflict.opponentEntryIds.length < 2) {
        issues.push(
          `story_frame conflict_stakes.opponentEntryIds needs ≥2 opponents (got ${conflict.opponentEntryIds.length})`,
        );
      }
      const oppSeen = new Set<string>();
      for (const opp of conflict.opponentEntryIds) {
        if (oppSeen.has(opp)) {
          issues.push(
            `story_frame conflict_stakes.opponentEntryIds has duplicate id: ${opp}`,
          );
        }
        oppSeen.add(opp);
        if (opp === conflict.protagonistEntryId) {
          issues.push(
            `story_frame conflict_stakes.opponentEntryIds must not include protagonistEntryId: ${opp}`,
          );
        }
        const entry = codexEntries.find((e) => e.id === opp);
        if (!entry) {
          issues.push(
            `story_frame conflict_stakes.opponentEntryId not found in codex_entries: ${opp}`,
          );
        } else if (entry.kind !== "character") {
          issues.push(
            `story_frame conflict_stakes.opponentEntryId must be kind=character (got ${entry.kind}): ${opp}`,
          );
        }
      }
    } else {
      issues.push("story_frame missing conflict_stakes card");
    }
  }

  for (const entry of codexEntries) {
    if (entry.kind === "character") {
      checkMajorDepth(entry, issues);
    }
  }

  for (const entry of codexEntries) {
    if (entry.kind !== "secret") continue;
    if (entry.data.authorApproved) {
      issues.push(
        `secret ${entry.id}: generated Architect drafts must keep authorApproved=false until explicit Workshop confirmation`,
      );
    }
  }

  for (const entry of codexEntries) {
    if ((entry as { kind: string }).kind === "hook") {
      issues.push(
        `codex_entries must not contain hook entries (use pending_hooks); found ${entry.id}`,
      );
    }
  }

  if (issues.length > 0) {
    throw new ArchitectValidationError(issues);
  }
}

/**
 * Non-empty roles projection for reviewers / UI (from codex characters).
 * Includes major seven depth layers + extra hard fields so character review
 * does not lose data. Never returns a blank stand-in for missing cast.
 */
export function projectArchitectRolesFromCodex(
  entries: ArchitectCodexEntries,
): string {
  const characters = entries.filter((e) => e.kind === "character");
  if (characters.length === 0) {
    return "(no characters in codex_entries)";
  }
  return characters
    .map((e) => {
      if (e.kind !== "character") return "";
      const d = e.data;
      const voiceBits: string[] = [];
      if (d.voice) {
        if (d.voice.sentenceLength) {
          voiceBits.push(`sentenceLength=${d.voice.sentenceLength}`);
        }
        if (d.voice.formalityLevel !== undefined) {
          voiceBits.push(`formalityLevel=${d.voice.formalityLevel}`);
        }
        if (d.voice.catchphrases?.length) {
          voiceBits.push(`catchphrases=${d.voice.catchphrases.join(",")}`);
        }
        if (d.voice.dialectHints?.length) {
          voiceBits.push(`dialectHints=${d.voice.dialectHints.join(",")}`);
        }
        if (d.voice.forbiddenWords?.length) {
          voiceBits.push(`forbiddenWords=${d.voice.forbiddenWords.join(",")}`);
        }
        if (voiceBits.length === 0) {
          voiceBits.push(JSON.stringify(d.voice));
        }
      }
      const lines = [
        `### ${e.name} (${e.id})`,
        `---ROLE---`,
        `id: ${e.id}`,
        `role: ${d.role}`,
        e.aliases?.length ? `aliases: ${e.aliases.join("; ")}` : null,
        e.tags?.length ? `tags: ${e.tags.join("; ")}` : null,
        e.description ? `description: ${e.description}` : null,
        e.notes ? `notes: ${e.notes}` : null,
        e.links?.length ? `links: ${JSON.stringify(e.links)}` : null,
        // --- seven layers ---
        d.motivation
          ? `motivation: surface=${d.motivation.surface}; hidden=${d.motivation.hidden}`
          : null,
        voiceBits.length > 0 ? `voice: ${voiceBits.join("; ")}` : null,
        d.weaknesses?.length ? `weaknesses: ${d.weaknesses.join("; ")}` : null,
        d.blindSpots?.length ? `blindSpots: ${d.blindSpots.join("; ")}` : null,
        d.quirkAllowlist?.length
          ? `quirkAllowlist: ${d.quirkAllowlist.join("; ")}`
          : null,
        d.signatureTics?.length
          ? `signatureTics: ${d.signatureTics.join("; ")}`
          : null,
        d.growthArc
          ? `growthArc: initialFlaw=${d.growthArc.initialFlaw}; currentStage=${d.growthArc.currentStage}; milestoneChapters=${d.growthArc.milestoneChapters.join(",")}`
          : null,
        // --- extra hard fields ---
        d.contrastDetail ? `contrastDetail: ${d.contrastDetail}` : null,
        d.behavioralConstraints?.length
          ? `behavioralConstraints: ${d.behavioralConstraints.join("; ")}`
          : null,
        d.currentLocation ? `currentLocation: ${d.currentLocation}` : null,
        d.currentState ? `currentState: ${d.currentState}` : null,
        d.knownInfo.length ? `knownInfo: ${d.knownInfo.join("; ")}` : null,
        d.unknownInfo.length ? `unknownInfo: ${d.unknownInfo.join("; ")}` : null,
        d.legacyRoleContent ? `legacyRoleContent: ${d.legacyRoleContent}` : null,
      ].filter((x): x is string => x !== null);
      return lines.join("\n");
    })
    .join("\n\n");
}

/**
 * Reviewer transient "book rules / context" projection from non-character codex
 * kinds (world_rule, cheat, glossary, secret) plus protagonist hard locks.
 * Characters stay in roles projection — this is not legacy book_rules truth.
 */
export function projectArchitectBookRulesFromCodex(
  entries: ArchitectCodexEntries,
): string {
  const protagonist = entries.find(
    (e) => e.kind === "character" && e.data.role === "protagonist",
  );
  const worldRules = entries.filter((e) => e.kind === "world_rule");
  const cheats = entries.filter((e) => e.kind === "cheat");
  const glossaries = entries.filter((e) => e.kind === "glossary");
  const secrets = entries.filter((e) => e.kind === "secret");

  const lines: string[] = ["# projected from codex_entries"];
  if (protagonist && protagonist.kind === "character") {
    lines.push(
      `## protagonist_locks`,
      `protagonist: ${protagonist.name}`,
      `behavioralConstraints: ${(protagonist.data.behavioralConstraints ?? []).join(", ")}`,
    );
  }

  lines.push("## world_rule");
  if (worldRules.length === 0) {
    lines.push("(no world_rule entries)");
  } else {
    for (const r of worldRules) {
      if (r.kind !== "world_rule") continue;
      lines.push(
        `- [${r.data.ruleType}/${r.data.scope}] ${r.name} (${r.id}): constraints=${r.data.constraints.join("; ")}`
          + (r.data.forbiddenAbilities?.length
            ? `; forbiddenAbilities=${r.data.forbiddenAbilities.join("; ")}`
            : "")
          + (r.data.raw ? `; raw=${r.data.raw}` : ""),
      );
    }
  }

  lines.push("## cheat");
  if (cheats.length === 0) {
    lines.push("(no cheat entries)");
  } else {
    for (const c of cheats) {
      if (c.kind !== "cheat") continue;
      const d = c.data;
      lines.push(
        `- ${c.name} (${c.id}): type=${d.cheatType}; maxLevel=${d.maxLevel}` +
          (d.currentLevel !== undefined ? `; currentLevel=${d.currentLevel}` : "") +
          (d.progress ? `; progress=${d.progress}` : "") +
          (d.abilities?.length ? `; abilities=${d.abilities.join(",")}` : "") +
          (d.usageConstraints?.length
            ? `; usageConstraints=${d.usageConstraints.join(",")}`
            : "") +
          (d.sideEffects?.length ? `; sideEffects=${d.sideEffects.join(",")}` : ""),
      );
    }
  }

  lines.push("## glossary");
  if (glossaries.length === 0) {
    lines.push("(no glossary entries)");
  } else {
    for (const g of glossaries) {
      if (g.kind !== "glossary") continue;
      const fields = g.data.fields
        ? Object.entries(g.data.fields)
            .map(([k, v]) => `${k}=${v}`)
            .join("; ")
        : "";
      lines.push(`- ${g.name} (${g.id})${fields ? `: ${fields}` : ""}`);
    }
  }

  lines.push("## secret");
  if (secrets.length === 0) {
    lines.push("(no secret entries)");
  } else {
    for (const s of secrets) {
      if (s.kind !== "secret") continue;
      const d = s.data;
      lines.push(
        `- ${s.name} (${s.id}): kind=${d.secretKind}; status=${d.status}; authorApproved=${d.authorApproved}` +
          (d.text ? `; text=${d.text}` : "") +
          (d.revealChapter !== undefined ? `; revealChapter=${d.revealChapter}` : "") +
          (d.revealSchedule ? `; revealSchedule=${d.revealSchedule}` : "") +
          (d.clues.length ? `; clues=${JSON.stringify(d.clues)}` : ""),
      );
    }
  }

  return lines.join("\n");
}
