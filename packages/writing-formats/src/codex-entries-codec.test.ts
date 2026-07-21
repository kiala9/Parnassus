import { describe, expect, it } from "vitest";
import type { ArchitectCodexEntries } from "@muses/writing-contracts";
import {
  buildCodexEntriesSourceMap,
  parseArchitectCodexEntries,
  serializeArchitectCodexEntries,
} from "./codex-entries-codec.js";
import {
  resolveBookBibleSemanticTarget,
  resolveSemanticTargetFromSourceMap,
} from "./semantic-map.js";
import { stableContentHash } from "./common.js";

function sampleEntries(): ArchitectCodexEntries {
  return [
    {
      id: "codex:character:shen",
      kind: "character",
      name: "沈砚",
      description: "观风者",
      notes: "冷静",
      data: {
        role: "protagonist",
        behavioralConstraints: ["不与王长老正面冲突"],
        knownInfo: [],
        unknownInfo: [],
        currentLocation: "山门",
        currentState: "稳",
      },
    },
    {
      id: "codex:world_rule:qi",
      kind: "world_rule",
      name: "气息上限",
      data: { ruleType: "general", scope: "universal", constraints: [] },
    },
  ];
}

describe("codex-entries-codec", () => {
  it("serializes stable canonical JSON and builds character field sourceMap", () => {
    const entries = sampleEntries();
    const text = serializeArchitectCodexEntries(entries);
    const map = buildCodexEntriesSourceMap(entries);

    expect(map.contentHash).toBe(stableContentHash(text));
    expect(map.entries.length).toBeGreaterThan(0);
    expect(
      map.entries.every((e) => e.target.section === "codex_entries"),
    ).toBe(true);
    expect(
      map.entries.every(
        (e) => e.target.section === "codex_entries" && e.target.kind === "character",
      ),
    ).toBe(true);
    // world_rule must not produce character targets
    expect(
      map.entries.some(
        (e) =>
          e.target.section === "codex_entries" && e.target.entryId === "codex:world_rule:qi",
      ),
    ).toBe(false);

    const nameEntry = map.entries.find(
      (e) =>
        e.target.section === "codex_entries"
        && e.target.entryId === "codex:character:shen"
        && e.target.field === "name",
    );
    expect(nameEntry).toBeDefined();
    expect(text.slice(nameEntry!.range.from, nameEntry!.range.to)).toBe(
      JSON.stringify("沈砚"),
    );
  });

  it("fail-closed: duplicate entry ids produce no targets for that id", () => {
    const dup = [
      ...sampleEntries(),
      {
        id: "codex:character:shen",
        kind: "character" as const,
        name: "沈砚·影",
        data: {
          role: "minor" as const,
          behavioralConstraints: [],
          knownInfo: [],
          unknownInfo: [],
        },
      },
    ];
    // Schema may still accept duplicates at array level — map must fail closed.
    const map = buildCodexEntriesSourceMap(dup as ArchitectCodexEntries);
    expect(
      map.entries.some(
        (e) =>
          e.target.section === "codex_entries"
          && e.target.entryId === "codex:character:shen",
      ),
    ).toBe(false);
  });

  it("resolveBookBibleSemanticTarget maps unique name range; ambiguous/missing fail closed", () => {
    const entries = sampleEntries();
    const text = serializeArchitectCodexEntries(entries);
    const map = buildCodexEntriesSourceMap(entries);
    const name = map.entries.find(
      (e) =>
        e.target.section === "codex_entries" && e.target.field === "name",
    )!;

    const hit = resolveSemanticTargetFromSourceMap(map, {
      charStart: name.range.from + 1,
      charEnd: name.range.to - 1,
      matchQuality: "exact",
    });
    expect(hit.available).toBe(true);
    expect(hit.target).toEqual({
      section: "codex_entries",
      entryId: "codex:character:shen",
      kind: "character",
      field: "name",
    });

    const miss = resolveBookBibleSemanticTarget({
      section: "codexEntries",
      sectionText: text,
      anchor: { charStart: 0, charEnd: 0, matchQuality: "none" },
      knownMap: map,
    });
    expect(miss.available).toBe(false);

    const viaParse = resolveBookBibleSemanticTarget({
      section: "codexEntries",
      sectionText: text,
      anchor: {
        charStart: name.range.from,
        charEnd: name.range.to,
        matchQuality: "exact",
      },
    });
    expect(viaParse.available).toBe(true);
    expect(viaParse.target).toEqual(name.target);
  });

  it("parseArchitectCodexEntries round-trips document", () => {
    const text = serializeArchitectCodexEntries(sampleEntries());
    const parsed = parseArchitectCodexEntries(text);
    expect(parsed.document[0]?.id).toBe("codex:character:shen");
    expect(serializeArchitectCodexEntries(parsed.document)).toBe(text);
  });

  it("maps every phase-1 scalar allowlist field and never maps deep/list fields", () => {
    const entries: ArchitectCodexEntries = [
      {
        id: "codex:character:lin",
        kind: "character",
        name: "林澈",
        description: "传记",
        notes: "备忘",
        data: {
          role: "protagonist",
          currentLocation: "京城",
          currentState: "负伤",
          contrastDetail: "外冷内热",
          legacyRoleContent: "旧角色卡",
          behavioralConstraints: ["不杀无辜"],
          knownInfo: ["知晓血脉"],
          unknownInfo: ["不知幕后"],
          weaknesses: ["心软"],
          blindSpots: ["轻信旧友"],
        },
      },
    ];
    const text = serializeArchitectCodexEntries(entries);
    const map = buildCodexEntriesSourceMap(entries);
    const fields = map.entries
      .filter(
        (e) =>
          e.target.section === "codex_entries"
          && e.target.entryId === "codex:character:lin",
      )
      .map((e) => e.target.field)
      .sort();
    expect(fields).toEqual([
      "data.contrastDetail",
      "data.currentLocation",
      "data.currentState",
      "data.legacyRoleContent",
      "data.role",
      "description",
      "name",
      "notes",
    ].sort());
    // Deep/list CharacterCodexData paths must stay unavailable (no nearest-map).
    for (const forbidden of [
      "data.behavioralConstraints",
      "data.knownInfo",
      "data.unknownInfo",
      "data.weaknesses",
      "data.blindSpots",
      "data.motivation",
      "data.voice",
    ]) {
      expect(fields).not.toContain(forbidden);
    }
    for (const field of fields) {
      const entry = map.entries.find(
        (e) =>
          e.target.section === "codex_entries"
          && e.target.entryId === "codex:character:lin"
          && e.target.field === field,
      )!;
      const hit = resolveSemanticTargetFromSourceMap(map, {
        charStart: entry.range.from,
        charEnd: entry.range.to,
        matchQuality: "exact",
      });
      expect(hit.available).toBe(true);
      expect(hit.target).toEqual({
        section: "codex_entries",
        entryId: "codex:character:lin",
        kind: "character",
        field,
      });
      // Slice must be the actual serialized token on the section text.
      expect(text.slice(entry.range.from, entry.range.to).length).toBeGreaterThan(0);
    }
  });

  it("ambiguous multi-entry containment on codex character map is fail-closed (no nearest)", () => {
    const entries = sampleEntries().slice(0, 1);
    const text = serializeArchitectCodexEntries(entries);
    const map = buildCodexEntriesSourceMap(entries);
    const name = map.entries.find(
      (e) =>
        e.target.section === "codex_entries" && e.target.field === "name",
    )!;
    const mid = Math.floor((name.range.from + name.range.to) / 2);
    const synthetic = {
      ...map,
      contentHash: stableContentHash(text),
      entries: [
        ...map.entries,
        {
          target: {
            section: "codex_entries" as const,
            entryId: "codex:character:shen",
            kind: "character" as const,
            field: "description" as const,
          },
          range: { from: name.range.from - 2, to: name.range.to + 2, line: 1, column: 1 },
        },
      ],
    };
    const result = resolveSemanticTargetFromSourceMap(synthetic, {
      matchQuality: "exact",
      charStart: mid,
      charEnd: mid,
    });
    expect(result).toEqual({ available: false, reason: "ambiguous" });
  });

  it("maps ranges against actual valid non-canonical JSON (not re-serialized canonical)", () => {
    // Valid schema payload, but key order / spacing differ from serializeArchitectCodexEntries.
    const nonCanonical = `[
  {
    "name": "沈砚",
    "kind": "character",
    "id":"codex:character:shen",
    "description":  "观风者",
    "data": {
      "currentLocation": "山门",
      "role": "protagonist",
      "behavioralConstraints": [],
      "knownInfo": [],
      "unknownInfo": []
    }
  }
]`;
    const canonical = serializeArchitectCodexEntries(sampleEntries().slice(0, 1));
    expect(nonCanonical).not.toBe(canonical);

    const parsed = parseArchitectCodexEntries(nonCanonical);
    expect(parsed.sourceMap.contentHash).toBe(stableContentHash(nonCanonical));
    expect(parsed.sourceMap.contentHash).not.toBe(stableContentHash(canonical));

    const name = parsed.sourceMap.entries.find(
      (e) =>
        e.target.section === "codex_entries"
        && e.target.entryId === "codex:character:shen"
        && e.target.field === "name",
    );
    expect(name).toBeDefined();
    // Offsets must slice the *input* text Marker anchors would use.
    expect(nonCanonical.slice(name!.range.from, name!.range.to)).toBe(
      JSON.stringify("沈砚"),
    );
    // Canonical-map offsets would be wrong on this input:
    const wrongMap = buildCodexEntriesSourceMap(parsed.document);
    const wrongName = wrongMap.entries.find(
      (e) =>
        e.target.section === "codex_entries" && e.target.field === "name",
    )!;
    expect(
      nonCanonical.slice(wrongName.range.from, wrongName.range.to),
    ).not.toBe(JSON.stringify("沈砚"));

    const resolved = resolveBookBibleSemanticTarget({
      section: "codexEntries",
      sectionText: nonCanonical,
      knownMap: parsed.sourceMap,
      anchor: {
        charStart: name!.range.from,
        charEnd: name!.range.to,
        matchQuality: "exact",
      },
    });
    expect(resolved.available).toBe(true);
    expect(resolved.target).toEqual({
      section: "codex_entries",
      entryId: "codex:character:shen",
      kind: "character",
      field: "name",
    });
  });
});
