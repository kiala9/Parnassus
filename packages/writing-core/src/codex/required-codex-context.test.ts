import { describe, expect, it } from "vitest";
import { CodexEntrySchema, type CodexEntry } from "@muses/writing-contracts";
import type { FrozenRequiredProjection } from "../context/emergency-prompt-receipt.js";
import {
  compileRequiredCodexContext,
  createEmptyPhase1RequiredContext,
  PHASE1_REQUIRED_PROJECTION_RENDERERS,
  PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
  verifyPhase1RequiredContext,
  type Phase1RequiredContext,
} from "./required-codex-context.js";

const base = {
  version: 1,
  aliases: [] as string[],
  tags: [] as string[],
  status: "active" as const,
  links: [] as never[],
  source: "manual" as const,
  legacyKeys: [] as string[],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function character(id: string, overrides: Record<string, unknown> = {}): CodexEntry {
  return CodexEntrySchema.parse({
    ...base,
    id,
    kind: "character",
    name: overrides.name ?? `角色-${id}`,
    aliases: overrides.aliases ?? [],
    ...(overrides.revealChapter !== undefined
      ? { revealChapter: overrides.revealChapter }
      : {}),
    ...(overrides.visibilityRange !== undefined
      ? { visibilityRange: overrides.visibilityRange }
      : {}),
    status: overrides.status ?? "active",
    version: overrides.version ?? 1,
    data: {
      role: "ally",
      motivation: { surface: "守约", hidden: "HIDDEN_MOTIVE" },
      knownInfo: ["已知线索"],
      unknownInfo: ["UNKNOWN_INFO_MUST_NOT_LEAK"],
      behavioralConstraints: ["不背弃同伴"],
      ...(overrides.data as object | undefined),
    },
  });
}

function secret(
  id: string,
  status: "hidden" | "revealed" | "retracted",
  revealChapter = 1,
): CodexEntry {
  return CodexEntrySchema.parse({
    ...base,
    id,
    kind: "secret",
    name: `秘密-${id}`,
    data: {
      text: "真相已经公开",
      secretKind: "identity",
      status,
      clues: [{ id: "clue-1", text: "HIDDEN_CLUE_MUST_NOT_LEAK", plantedChapter: 1 }],
      revealChapter,
      authorApproved: true,
      revealSchedule: "第1章",
    },
  });
}

function compile(
  entries: readonly CodexEntry[],
  ids: readonly string[],
  cap = 100_000,
) {
  return compileRequiredCodexContext({
    entries,
    requiredEntryIds: ids,
    atChapter: 4,
    requiredCoreTokenCap: cap,
    projectionRendererVersion: PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
  });
}

describe("compileRequiredCodexContext", () => {
  it("resolves only exact ids and normalizes duplicate ordering", () => {
    const a = character("codex:character:a", { name: "甲", aliases: ["阿甲"] });
    const b = character("codex:character:b", { name: "乙" });
    const result = compile([b, a], [" codex:character:b ", "codex:character:a", "codex:character:b"]);
    expect(result.status).toBe("READY");
    if (result.status !== "READY") return;
    expect(result.requiredProjections.map((projection) => projection.refId)).toEqual([
      "codex:character:a",
      "codex:character:b",
    ]);

    const byName = compile([a], ["甲"]);
    expect(byName).toMatchObject({
      status: "BLOCKED",
      blockers: [{ code: "UNRESOLVED_REF", refId: "甲" }],
    });
    const byAlias = compile([a], ["阿甲"]);
    expect(byAlias).toMatchObject({ status: "BLOCKED" });
  });

  it("blocks missing, archived, and ambiguous exact refs", () => {
    expect(compile([], ["missing"])).toMatchObject({
      status: "BLOCKED",
      blockers: [{ code: "UNRESOLVED_REF", refId: "missing" }],
    });
    expect(compile([character("archived", { status: "archived" })], ["archived"]))
      .toMatchObject({ status: "BLOCKED", blockers: [{ code: "UNRESOLVED_REF" }] });
    const duplicate = character("duplicate");
    expect(compile([duplicate, duplicate], ["duplicate"]))
      .toMatchObject({ status: "BLOCKED", blockers: [{ code: "UNRESOLVED_REF" }] });
  });

  it("blocks future/filtered refs and hidden or future secrets", () => {
    expect(compile([character("future", { revealChapter: 9 })], ["future"]))
      .toMatchObject({
        status: "BLOCKED",
        blockers: [{
          code: "EMERGENCY_SCOPE_BLOCKED",
          resolvedRefIds: ["future"],
          requiredRefSetHash: expect.stringMatching(/^sha256:/),
        }],
      });
    expect(compile([character("filtered", { visibilityRange: [5, 8] })], ["filtered"]))
      .toMatchObject({ status: "BLOCKED", blockers: [{ code: "EMERGENCY_SCOPE_BLOCKED" }] });
    expect(compile([secret("hidden", "hidden")], ["hidden"]))
      .toMatchObject({ status: "BLOCKED", blockers: [{ code: "EMERGENCY_SCOPE_BLOCKED" }] });
    expect(compile([secret("future-secret", "revealed", 9)], ["future-secret"]))
      .toMatchObject({ status: "BLOCKED", blockers: [{ code: "EMERGENCY_SCOPE_BLOCKED" }] });
  });

  it("fails closed for an unsupported required entry shape", () => {
    const unsupported = { ...character("unsupported"), kind: "future_kind" } as unknown as CodexEntry;
    expect(compile([unsupported], ["unsupported"])).toMatchObject({
      status: "BLOCKED",
      blockers: [{ code: "UNSUPPORTED_PROJECTION", refId: "unsupported" }],
    });
  });

  it("builds authority revisions whose canonical hash changes with version or content", () => {
    const first = compile([character("revision")], ["revision"]);
    const versioned = compile([character("revision", { version: 2 })], ["revision"]);
    const changed = compile([
      character("revision", { data: { currentState: "已经负伤" } }),
    ], ["revision"]);
    expect(first.status).toBe("READY");
    expect(versioned.status).toBe("READY");
    expect(changed.status).toBe("READY");
    if (first.status !== "READY" || versioned.status !== "READY" || changed.status !== "READY") return;
    const a = first.requiredProjections[0]!.sourceRevision;
    const b = versioned.requiredProjections[0]!.sourceRevision;
    const c = changed.requiredProjections[0]!.sourceRevision;
    expect(a).toMatchObject({ authority: "CODEX", artifactId: "revision", revision: "1" });
    expect(b.revision).toBe("2");
    expect(new Set([a.contentHash, b.contentHash, c.contentHash]).size).toBe(3);
  });

  it("deep-freezes the complete live READY result as defense in depth", () => {
    const result = compile([character("frozen")], ["frozen"]);
    expect(result.status).toBe("READY");
    if (result.status !== "READY") return;
    const required = result.requiredProjections[0]!;
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.requiredProjections)).toBe(true);
    expect(Object.isFrozen(result.phase1RequiredContext)).toBe(true);
    expect(Object.isFrozen(result.tokenStats)).toBe(true);
    expect(Object.isFrozen(required)).toBe(true);
    expect(Object.isFrozen(required.sourceRevision)).toBe(true);
    expect(Object.isFrozen(required.projectionPayload)).toBe(true);
    expect(() => {
      (required.projectionPayload as { name: string }).name = "tampered";
    }).toThrow();
  });

  it("pins exact projection-set membership and versioned token stats across persistence", () => {
    const ready = compile([character("set-a"), character("set-b")], ["set-a", "set-b"]);
    expect(ready.status).toBe("READY");
    if (ready.status !== "READY") return;
    expect(verifyPhase1RequiredContext(ready.phase1RequiredContext)).toEqual({ ok: true });

    const roundTrip = (): Phase1RequiredContext =>
      JSON.parse(JSON.stringify(ready.phase1RequiredContext)) as Phase1RequiredContext;
    const deleted = roundTrip();
    (deleted.requiredProjections as FrozenRequiredProjection[]).splice(0, 1);
    const added = roundTrip();
    (added.requiredProjections as FrozenRequiredProjection[]).push(
      structuredClone(ready.requiredProjections[0]!),
    );
    const duplicate = roundTrip();
    (duplicate.requiredProjections as FrozenRequiredProjection[]).push(
      structuredClone(duplicate.requiredProjections[0]!),
    );
    const substituted = roundTrip();
    (substituted.requiredProjections as FrozenRequiredProjection[])[0] =
      structuredClone(ready.requiredProjections[1]!);

    for (const invalid of [deleted, added, duplicate, substituted]) {
      expect(verifyPhase1RequiredContext(invalid).ok).toBe(false);
    }

    const reordered = roundTrip();
    (reordered.requiredProjections as FrozenRequiredProjection[]).reverse();
    expect(verifyPhase1RequiredContext(reordered)).toEqual({ ok: true });

    const requiredTokens = roundTrip();
    (requiredTokens.tokenStats as { requiredTokens: number }).requiredTokens += 1;
    const policy = roundTrip();
    (policy.tokenStats as { policyVersion: string }).policyVersion = "stale-policy";
    const limit = roundTrip();
    (limit.tokenStats as { limitTokens: number }).limitTokens += 1;
    for (const invalid of [requiredTokens, policy, limit]) {
      expect(verifyPhase1RequiredContext(invalid).ok).toBe(false);
    }
  });

  it("accepts only correctly pinned empty contexts", () => {
    const compiled = compile([], []);
    expect(compiled.status).toBe("READY");
    if (compiled.status !== "READY") return;
    expect(verifyPhase1RequiredContext(compiled.phase1RequiredContext)).toEqual({ ok: true });
    expect(verifyPhase1RequiredContext(createEmptyPhase1RequiredContext())).toEqual({ ok: true });
  });

  it("emits minimal safe character and revealed-secret projections", () => {
    const result = compile([character("safe"), secret("revealed", "revealed")], ["safe", "revealed"]);
    expect(result.status).toBe("READY");
    if (result.status !== "READY") return;
    const serialized = JSON.stringify(result.requiredProjections);
    expect(serialized).toContain("已知线索");
    expect(serialized).toContain("真相已经公开");
    expect(serialized).not.toContain("UNKNOWN_INFO_MUST_NOT_LEAK");
    expect(serialized).not.toContain("HIDDEN_MOTIVE");
    expect(serialized).not.toContain("HIDDEN_CLUE_MUST_NOT_LEAK");
    expect(serialized).not.toContain("createdAt");
  });

  it("supports deterministic projections for every Phase -1 supported kind", () => {
    const entries = [
      character("character"),
      CodexEntrySchema.parse({ ...base, id: "hook", kind: "hook", name: "断剑", data: { description: "雨夜回响", type: "mystery", startChapter: 1, expectedPayoff: "FUTURE_PAYOFF", notes: "HIDDEN_NOTES" } }),
      CodexEntrySchema.parse({ ...base, id: "rule", kind: "world_rule", name: "上限", data: { ruleType: "power_ceiling", scope: "universal", constraints: ["不得越境"] } }),
      CodexEntrySchema.parse({ ...base, id: "cheat", kind: "cheat", name: "系统", data: { cheatType: "system", maxLevel: 9, abilities: ["扫描"], usageConstraints: ["每日一次"] } }),
      CodexEntrySchema.parse({ ...base, id: "glossary", kind: "glossary", name: "灵石", data: { fields: { 定义: "修行货币" } } }),
      secret("secret", "revealed"),
    ];
    const result = compile(entries, entries.map((entry) => entry.id));
    expect(result.status).toBe("READY");
    if (result.status !== "READY") return;
    const rendered = result.requiredProjections.map((projection) =>
      PHASE1_REQUIRED_PROJECTION_RENDERERS[projection.projectionRendererVersion]!(projection.projectionPayload)
    );
    expect(rendered.every((value) => value.length > 0)).toBe(true);
    expect(rendered.join("\n")).not.toContain("FUTURE_PAYOFF");
    expect(rendered.join("\n")).not.toContain("HIDDEN_NOTES");
    expect(compile(entries, entries.map((entry) => entry.id))).toEqual(result);
  });

  it("never truncates required content and returns exact over-budget counts", () => {
    const required = character("large", { data: { currentState: "长".repeat(8_000) } });
    const full = compile([required], ["large"]);
    expect(full.status).toBe("READY");
    if (full.status !== "READY") return;
    expect(JSON.stringify(full.requiredProjections)).toContain("长".repeat(8_000));
    const over = compile([required], ["large"], full.tokenStats.requiredTokens - 1);
    expect(over).toMatchObject({
      status: "BLOCKED",
      blockers: [{
        code: "EMERGENCY_CORE_OVER_BUDGET",
        requiredTokens: full.tokenStats.requiredTokens,
        limitTokens: full.tokenStats.requiredTokens - 1,
      }],
    });
  });

  it("keeps an exact required projection even beside legacy-sized optional inputs", () => {
    const required = character("required", { data: { currentState: "REQUIRED_FULL_STATE".repeat(300) } });
    const optional = Array.from({ length: 40 }, (_, index) =>
      character(`optional-${index}`, { data: { currentState: "可选".repeat(500) } })
    );
    const result = compile([...optional, required], ["required"]);
    expect(result.status).toBe("READY");
    if (result.status !== "READY") return;
    expect(result.requiredProjections).toHaveLength(1);
    expect(JSON.stringify(result.requiredProjections[0])).toContain("REQUIRED_FULL_STATE".repeat(300));
  });
});
