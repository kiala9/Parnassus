import { describe, expect, it } from "vitest";
import type {
  CodexEntry,
  FoundationDraftV2,
} from "@muses/writing-contracts";
import {
  ArchitectFinalizationError,
  buildArchitectV2DesiredEntries,
  buildArchitectV2ProposalEntries,
  planArchitectV2Finalization,
} from "./architect-finalization-v2.js";

const HOOKS = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 灭门真凶 | mystery | planted | 0 | 0 | 揭开 | slow-burn | true |  |
| H002 | 旧剑 | promise | planted | 0 | 0 | 重铸 | mid-arc | false |  |
| H003 | 债 | debt | planted | 0 | 0 | 还清 | near-term | false |  |
`;

function majorChar(
  id: string,
  name: string,
  role: "protagonist" | "antagonist" | "ally",
) {
  return {
    id,
    kind: "character" as const,
    name,
    data: {
      role,
      knownInfo: [] as string[],
      unknownInfo: [] as string[],
      behavioralConstraints: ["锁"],
    },
  };
}

function baseDraft(
  overrides: Partial<FoundationDraftV2> = {},
): FoundationDraftV2 {
  return {
    schemaVersion: 2,
    story_frame: "sf",
    volume_map: "vm",
    codex_entries: [
      majorChar("codex:character:shen", "沈砚", "protagonist"),
      majorChar("codex:character:wang", "王", "antagonist"),
    ],
    pending_hooks: HOOKS,
    ...overrides,
  };
}

function asEntry(
  input: {
    id: string;
    kind: CodexEntry["kind"];
    name: string;
    source?: CodexEntry["source"];
    version?: number;
    data?: CodexEntry["data"];
  },
): CodexEntry {
  return {
    id: input.id,
    kind: input.kind,
    name: input.name,
    version: input.version ?? 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: input.source ?? "architect",
    sourceChapter: 0,
    legacyKeys: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    data: (input.data ??
      (input.kind === "character"
        ? {
            role: "protagonist",
            knownInfo: [],
            unknownInfo: [],
            behavioralConstraints: [],
          }
        : input.kind === "hook"
          ? {
              description: "d",
              type: "mystery",
              startChapter: 0,
            }
          : { fields: {} })) as CodexEntry["data"],
  } as CodexEntry;
}

describe("buildArchitectV2DesiredEntries", () => {
  it("maps codex_entries + hooks with stable ids and architect provenance", () => {
    const desired = buildArchitectV2DesiredEntries(baseDraft());
    expect(desired.every((e) => e.source === "architect")).toBe(true);
    expect(desired.every((e) => e.sourceChapter === 0)).toBe(true);
    expect(desired.map((e) => e.id)).toEqual(
      expect.arrayContaining([
        "codex:character:shen",
        "codex:character:wang",
        "codex:hook:H001",
        "codex:hook:H002",
        "codex:hook:H003",
      ]),
    );
    const h1 = desired.find((e) => e.id === "codex:hook:H001")!;
    expect(h1.kind).toBe("hook");
    expect(h1.name).toBe("灭门真凶");
    if (h1.kind === "hook") {
      expect(h1.data.description).toBe("灭门真凶");
      expect(h1.data.payoffTiming).toBe("slow-burn");
      expect(h1.data.coreHook).toBe(true);
      expect(h1.data.startChapter).toBe(0);
    }
  });

  it("fails closed on secret lacking authorApproved + revealSchedule", () => {
    expect(() =>
      buildArchitectV2DesiredEntries(
        baseDraft({
          codex_entries: [
            majorChar("codex:character:shen", "沈", "protagonist"),
            {
              id: "codex:secret:s1",
              kind: "secret",
              name: "真相",
              data: {
                text: "x",
                secretKind: "identity",
                status: "hidden",
                clues: [],
                authorApproved: false,
              },
            },
          ],
        }),
      ),
    ).toThrow(ArchitectFinalizationError);
    expect(() =>
      buildArchitectV2DesiredEntries(
        baseDraft({
          codex_entries: [
            majorChar("codex:character:shen", "沈", "protagonist"),
            {
              id: "codex:secret:s1",
              kind: "secret",
              name: "真相",
              data: {
                text: "x",
                secretKind: "identity",
                status: "hidden",
                clues: [],
                authorApproved: true,
                revealSchedule: "  ",
              },
            },
          ],
        }),
      ),
    ).toThrow(/revealSchedule|secret_not_approved/i);
  });

  it("accepts approved secret with schedule", () => {
    const desired = buildArchitectV2DesiredEntries(
      baseDraft({
        codex_entries: [
          majorChar("codex:character:shen", "沈", "protagonist"),
          {
            id: "codex:secret:s1",
            kind: "secret",
            name: "真相",
            data: {
              text: "x",
              secretKind: "identity",
              status: "hidden",
              clues: [],
              authorApproved: true,
              revealSchedule: "卷二中段",
            },
          },
        ],
      }),
    );
    expect(desired.some((e) => e.id === "codex:secret:s1")).toBe(true);
  });

  it("keeps an unapproved secret draft available for chapter >=1 proposal review", () => {
    const desired = buildArchitectV2ProposalEntries(
      baseDraft({
        codex_entries: [
          majorChar("codex:character:shen", "沈", "protagonist"),
          {
            id: "codex:secret:pending",
            kind: "secret",
            name: "待确认真相",
            data: {
              text: "x",
              secretKind: "identity",
              status: "hidden",
              clues: [],
              authorApproved: false,
            },
          },
        ],
      }),
    );
    expect(desired.some((entry) => entry.id === "codex:secret:pending")).toBe(true);
  });

  it("fails closed on duplicate desired ids", () => {
    expect(() =>
      buildArchitectV2DesiredEntries(
        baseDraft({
          codex_entries: [
            majorChar("codex:character:shen", "沈", "protagonist"),
            majorChar("codex:character:shen", "沈2", "ally"),
          ],
        }),
      ),
    ).toThrow(/duplicate/i);
  });
});

describe("planArchitectV2Finalization", () => {
  it("first final: creates missing ids and conflicts every preexisting id", () => {
    const draft = baseDraft();
    const current = [
      asEntry({
        id: "codex:character:shen",
        kind: "character",
        name: "旧沈",
        source: "manual",
        version: 3,
      }),
    ];
    const plan = planArchitectV2Finalization(draft, current, null);
    const creates = plan.ops.filter((o) => o.expectedVersion === null);
    expect(creates.map((o) => o.input.id)).toEqual(
      expect.arrayContaining([
        "codex:character:wang",
        "codex:hook:H001",
        "codex:hook:H002",
        "codex:hook:H003",
      ]),
    );
    expect(creates.some((o) => o.input.id === "codex:character:shen")).toBe(
      false,
    );
    expect(
      plan.conflicts.some(
        (c) => c.code === "preexisting_id" && c.entryId === "codex:character:shen",
      ),
    ).toBe(true);
  });

  it("matching regen updates architect entries at prior receipt version", () => {
    const draft = baseDraft();
    const current = [
      asEntry({
        id: "codex:character:shen",
        kind: "character",
        name: "旧",
        source: "architect",
        version: 2,
      }),
      asEntry({
        id: "codex:character:wang",
        kind: "character",
        name: "旧王",
        source: "architect",
        version: 1,
      }),
      asEntry({
        id: "codex:hook:H001",
        kind: "hook",
        name: "H001",
        source: "architect",
        version: 1,
        data: {
          description: "old",
          type: "mystery",
          startChapter: 0,
        },
      }),
    ];
    const receipt = {
      "codex:character:shen": 2,
      "codex:character:wang": 1,
      "codex:hook:H001": 1,
    };
    const plan = planArchitectV2Finalization(draft, current, receipt);
    const shenOp = plan.ops.find((o) => o.input.id === "codex:character:shen");
    expect(shenOp?.expectedVersion).toBe(2);
    expect(shenOp?.input.name).toBe("沈砚");
    expect(shenOp?.source).toBe("architect");
    // H002/H003 not in store → create
    expect(
      plan.ops.some(
        (o) => o.input.id === "codex:hook:H002" && o.expectedVersion === null,
      ),
    ).toBe(true);
  });

  it("manual and version conflicts are preserved (no overwrite)", () => {
    const draft = baseDraft();
    const current = [
      asEntry({
        id: "codex:character:shen",
        kind: "character",
        name: "手改",
        source: "manual",
        version: 1,
      }),
      asEntry({
        id: "codex:character:wang",
        kind: "character",
        name: "王",
        source: "architect",
        version: 5,
      }),
    ];
    const receipt = {
      "codex:character:shen": 1,
      "codex:character:wang": 4,
    };
    const plan = planArchitectV2Finalization(draft, current, receipt);
    expect(
      plan.ops.some((o) => o.input.id === "codex:character:shen"),
    ).toBe(false);
    expect(
      plan.conflicts.some(
        (c) => c.code === "manual_preserve" && c.entryId === "codex:character:shen",
      ),
    ).toBe(true);
    expect(
      plan.conflicts.some(
        (c) =>
          c.code === "version_mismatch" && c.entryId === "codex:character:wang",
      ),
    ).toBe(true);
  });

  it("removed receipt id archives when ownership/version match", () => {
    const draft = baseDraft({
      codex_entries: [majorChar("codex:character:shen", "沈砚", "protagonist")],
      pending_hooks: HOOKS,
    });
    const current = [
      asEntry({
        id: "codex:character:shen",
        kind: "character",
        name: "沈",
        source: "architect",
        version: 1,
      }),
      asEntry({
        id: "codex:character:gone",
        kind: "character",
        name: "已删",
        source: "architect",
        version: 2,
      }),
    ];
    Object.assign(current[1]!, {
      revealChapter: 8,
      visibilityRange: [2, 12] as [number, number],
    });
    const receipt = {
      "codex:character:shen": 1,
      "codex:character:gone": 2,
    };
    const plan = planArchitectV2Finalization(draft, current, receipt);
    const archive = plan.ops.find((o) => o.input.id === "codex:character:gone");
    expect(archive?.expectedVersion).toBe(2);
    expect(archive?.input.status).toBe("archived");
    expect(archive?.input.revealChapter).toBe(8);
    expect(archive?.input.visibilityRange).toEqual([2, 12]);
    expect(plan.managedIds).toContain("codex:character:gone");
  });

  it("removed receipt id conflicts when manual or version drifted", () => {
    const draft = baseDraft({
      codex_entries: [majorChar("codex:character:shen", "沈砚", "protagonist")],
    });
    const current = [
      asEntry({
        id: "codex:character:shen",
        kind: "character",
        name: "沈",
        source: "architect",
        version: 1,
      }),
      asEntry({
        id: "codex:character:manual-gone",
        kind: "character",
        name: "手改",
        source: "manual",
        version: 1,
      }),
    ];
    const receipt = {
      "codex:character:shen": 1,
      "codex:character:manual-gone": 1,
    };
    const plan = planArchitectV2Finalization(draft, current, receipt);
    expect(
      plan.ops.some((o) => o.input.id === "codex:character:manual-gone"),
    ).toBe(false);
    expect(
      plan.conflicts.some(
        (c) =>
          c.code === "archive_blocked" &&
          c.entryId === "codex:character:manual-gone",
      ),
    ).toBe(true);
  });
});
