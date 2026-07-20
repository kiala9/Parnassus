import { describe, it, expect } from "vitest";
import { buildAliasMap, normalizeQuery } from "./normalize.js";
import { emptyRuntimeState, type RuntimeState, type Character } from "@muses/writing-contracts";
import { readModelFromState } from "../../test-support/read-model-from-state.js";

function stateWith(chars: Character[]): RuntimeState {
  return { ...emptyRuntimeState(), characters: chars };
}
const lin: Character = {
  id: "char_lin", name: "林烬", role: "protagonist",
  tags: [], aliases: ["她", "小林"], knownInfo: [], unknownInfo: [],
};

describe("buildAliasMap", () => {
  it("maps name and aliases to entityId, skips length<=1 tokens", () => {
    const m = buildAliasMap(stateWith([lin]), readModelFromState(stateWith([lin])));
    expect(m.get("林烬")).toBe("char_lin");
    expect(m.get("小林")).toBe("char_lin");
    expect(m.has("她")).toBe(false); // single char never auto-aliased
  });
});

describe("normalizeQuery", () => {
  const st = stateWith([lin]);
  it("resolves a textual subject to entityId", () => {
    const q = normalizeQuery({ atChapter: 8, purpose: "write_chapter", subject: "小林" }, st, readModelFromState(st));
    expect(q.entityIds).toContain("char_lin");
  });
  it("drops a bare single-char keyword (Chinese short-token protection)", () => {
    const q = normalizeQuery({ atChapter: 8, purpose: "write_chapter", keywords: ["林", "黑钥匙"] }, st, readModelFromState(st));
    expect(q.keywords).toEqual(["黑钥匙"]);
  });
  it("keeps a single-char keyword if it is an exact alias", () => {
    const withDoor = stateWith([{ ...lin, aliases: ["门"] }]);
    const q = normalizeQuery({ atChapter: 8, purpose: "write_chapter", keywords: ["门"] }, withDoor, readModelFromState(withDoor));
    expect(q.entityIds).toContain("char_lin");
  });
  it("defaults temporalScope to live_only", () => {
    const q = normalizeQuery({ atChapter: 8, purpose: "write_chapter" }, st, readModelFromState(st));
    expect(q.temporalScope).toBe("live_only");
  });
});
