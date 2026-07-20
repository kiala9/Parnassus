import { describe, it, expect } from "vitest";
import { buildSecretDelta, buildClueDelta, effectiveSecrets, renderSecretsForWriter, renderSecretsForAuditor } from "./secrets.js";
import type { Secret, RuntimeState } from "@muses/writing-contracts";
import { readModelFromState } from "../../test-support/read-model-from-state.js";

const baseSecret = (over: Partial<Secret> = {}): Secret => ({
  id: "secret_1", text: "凶手是管家老周", kind: "culprit", revealChapter: 20,
  status: "hidden", clues: [], createdAt: "t", ...over,
});

describe("buildSecretDelta", () => {
  it("creates a hidden secret upsert", () => {
    const { secret, delta } = buildSecretDelta(
      { text: "凶手是管家老周", revealChapter: 20, kind: "culprit" },
      { secretId: "secret_1", createdAt: "t", decidedAtChapter: 3 },
    );
    expect(secret.status).toBe("hidden");
    expect(secret.clues).toEqual([]);
    expect(delta.secretOps?.upsert).toEqual([secret]);
    expect(delta.chapter).toBe(3);
  });
});

describe("buildClueDelta", () => {
  it("appends a clue to the existing secret and re-upserts", () => {
    const existing = baseSecret({ clues: [{ id: "clue_0", text: "旧伏笔", plantedChapter: 2 }] });
    const { clue, delta } = buildClueDelta(
      { secretId: "secret_1", text: "管家手背的烫疤", plantedChapter: 5, misleading: false },
      { clueId: "clue_1", decidedAtChapter: 5, existingSecret: existing },
    );
    expect(clue.id).toBe("clue_1");
    const upserted = delta.secretOps!.upsert[0]!;
    expect(upserted.clues).toHaveLength(2);
    expect(upserted.clues[1]!.text).toBe("管家手背的烫疤");
  });

  it("flags misleading clues (red herring)", () => {
    const { clue } = buildClueDelta(
      { secretId: "secret_1", text: "园丁的可疑沉默", plantedChapter: 6, misleading: true },
      { clueId: "clue_2", decidedAtChapter: 6, existingSecret: baseSecret() },
    );
    expect(clue.misleading).toBe(true);
  });
});

describe("effectiveSecrets", () => {
  it("drops retracted; empty readModel yields empty", () => {
    const emptyRm = readModelFromState({} as RuntimeState);
    expect(effectiveSecrets({} as RuntimeState, emptyRm)).toEqual([]);
    const state = { secrets: [baseSecret(), baseSecret({ id: "secret_2", status: "retracted" })] } as RuntimeState;
    const out = effectiveSecrets(state, readModelFromState(state));
    expect(out.map((s) => s.id)).toEqual(["secret_1"]);
  });
});

describe("renderSecretsForWriter", () => {
  it("emits 保密令 only for hidden secrets revealing later than current chapter", () => {
    const lines = renderSecretsForWriter([baseSecret({ revealChapter: 20 })], 5);
    expect(lines.join("\n")).toContain("[本格·保密]");
    expect(lines.join("\n")).toContain("第20章揭晓前");
  });

  it("does NOT emit 保密令 once current chapter reaches reveal", () => {
    const lines = renderSecretsForWriter([baseSecret({ revealChapter: 5 })], 5);
    expect(lines.join("\n")).not.toContain("[本格·保密]");
  });

  it("emits 伏笔 directive for clues planted at the current chapter", () => {
    const s = baseSecret({ clues: [{ id: "clue_1", text: "管家手背的烫疤", plantedChapter: 5 }] });
    const lines = renderSecretsForWriter([s], 5);
    expect(lines.join("\n")).toContain("[本格·伏笔]");
    expect(lines.join("\n")).toContain("管家手背的烫疤");
  });
});

describe("renderSecretsForAuditor", () => {
  it("renders the ledger with fair clues vs red herrings separated", () => {
    const s = baseSecret({ clues: [
      { id: "c1", text: "烫疤", plantedChapter: 4 },
      { id: "c2", text: "园丁的沉默", plantedChapter: 6, misleading: true },
    ] });
    const out = renderSecretsForAuditor([s], 10);
    expect(out).toContain("公平伏笔");
    expect(out).toContain("烫疤");
    expect(out).toContain("红鲱鱼");
    expect(out).toContain("园丁的沉默");
  });

  it("returns empty string for empty ledger", () => {
    expect(renderSecretsForAuditor([], 1)).toBe("");
  });
});
