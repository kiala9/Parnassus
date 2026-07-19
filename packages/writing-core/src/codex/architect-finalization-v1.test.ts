import { describe, expect, it } from "vitest";
import type { FoundationDraftV1 } from "@muses/writing-contracts";
import {
  ArchitectV1FinalizationError,
  buildArchitectV1DesiredEntries,
  extractProtagonistBehavioralConstraints,
  stableSlug,
} from "./architect-finalization-v1.js";

const HOOKS = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 灭门真凶 | mystery | planted | 0 | 0 | 揭开 | slow-burn | true |  |
| H002 | 旧剑 | promise | planted | 0 | 0 | 重铸 | mid-arc | false |  |
| H003 | 债 | debt | planted | 0 | 0 | 还清 | near-term | false |  |
`;

const ROLES = `---ROLE---
name: 沈砚
tier: major
---CONTENT---
冷面书生，杂役院起家。

---ROLE---
name: 王长老
tier: major
---CONTENT---
慈面蛇心。

---ROLE---
name: 李捕头
tier: secondary
---CONTENT---
路人甲升级线。
`;

const BOOK_RULES = `---
version: "1.0"
protagonist:
  name: 沈砚
  personalityLock: [冷, 执]
  behavioralConstraints: [不滥杀无辜, 不跪权贵]
genreLock:
  primary: 仙侠
  forbidden: [无脑爽文]
prohibitions:
  - 禁止穿越回档
  - 禁止系统商城
---
`;

function draft(overrides: Partial<FoundationDraftV1> = {}): FoundationDraftV1 {
  return {
    storyFrame: "世界设定散文",
    volumeMap: "卷纲",
    roles: ROLES,
    bookRules: BOOK_RULES,
    pendingHooks: HOOKS,
    ...overrides,
  };
}

describe("stableSlug / extractProtagonistBehavioralConstraints", () => {
  it("is deterministic", () => {
    expect(stableSlug("沈砚")).toBe(stableSlug("沈砚"));
    expect(stableSlug("Shen Yan")).toBe("shen-yan");
  });

  it("extracts behavioralConstraints from structured bookRules", () => {
    expect(extractProtagonistBehavioralConstraints(BOOK_RULES)).toEqual([
      "不滥杀无辜",
      "不跪权贵",
    ]);
  });
});

describe("buildArchitectV1DesiredEntries", () => {
  it("produces deterministic stable ids across reruns", () => {
    const a = buildArchitectV1DesiredEntries(draft());
    const b = buildArchitectV1DesiredEntries(draft());
    expect(a.map((e) => e.id)).toEqual(b.map((e) => e.id));
    expect(a.every((e) => e.source === "architect")).toBe(true);
    expect(a.every((e) => e.sourceChapter === 0)).toBe(true);
  });

  it("maps roles: protagonist by exact name, major→ally, secondary→minor", () => {
    const entries = buildArchitectV1DesiredEntries(draft());
    const chars = entries.filter((e) => e.kind === "character");
    expect(chars).toHaveLength(3);

    const shen = chars.find((e) => e.name === "沈砚")!;
    expect(shen.id).toBe(`codex:character:${stableSlug("沈砚")}`);
    if (shen.kind === "character") {
      expect(shen.data.role).toBe("protagonist");
      expect(shen.data.legacyRoleContent).toContain("冷面书生");
      expect(shen.data.behavioralConstraints).toEqual([
        "不滥杀无辜",
        "不跪权贵",
      ]);
      // no invented deep facts
      expect(shen.data.motivation).toBeUndefined();
      expect(shen.data.voice).toBeUndefined();
    }

    const wang = chars.find((e) => e.name === "王长老")!;
    if (wang.kind === "character") {
      expect(wang.data.role).toBe("ally");
      expect(wang.data.behavioralConstraints).toEqual([]);
    }

    const li = chars.find((e) => e.name === "李捕头")!;
    if (li.kind === "character") {
      expect(li.data.role).toBe("minor");
    }
  });

  it("persists bookRules losslessly in world_rule raw; genre_contract when locks present", () => {
    const entries = buildArchitectV1DesiredEntries(draft());
    const rule = entries.find((e) => e.kind === "world_rule")!;
    expect(rule.id).toBe("codex:world_rule:book-rules");
    if (rule.kind === "world_rule") {
      expect(rule.data.raw).toBe(BOOK_RULES);
      expect(rule.data.ruleType).toBe("genre_contract");
      expect(rule.data.constraints).toEqual(
        expect.arrayContaining(["禁止穿越回档", "禁止系统商城"]),
      );
    }
  });

  it("uses general ruleType when no genreLock/prohibitions", () => {
    const plain = `---
version: "1.0"
protagonist:
  name: 沈砚
  behavioralConstraints: [守信]
---
`;
    const entries = buildArchitectV1DesiredEntries(
      draft({ bookRules: plain }),
    );
    const rule = entries.find((e) => e.kind === "world_rule")!;
    if (rule.kind === "world_rule") {
      expect(rule.data.ruleType).toBe("general");
      expect(rule.data.raw).toBe(plain);
    }
  });

  it("converts every hook losslessly to codex:hook:<id>", () => {
    const entries = buildArchitectV1DesiredEntries(draft());
    const hooks = entries.filter((e) => e.kind === "hook");
    expect(hooks.map((e) => e.id)).toEqual([
      "codex:hook:H001",
      "codex:hook:H002",
      "codex:hook:H003",
    ]);
    const h1 = hooks[0]!;
    if (h1.kind === "hook") {
      expect(h1.data.description).toBe("灭门真凶");
      expect(h1.data.payoffTiming).toBe("slow-burn");
      expect(h1.data.coreHook).toBe(true);
    }
  });

  it("fails closed on duplicate stable character ids", () => {
    const dupRoles = `---ROLE---
name: 沈砚
tier: major
---CONTENT---
A

---ROLE---
name: 沈砚
tier: secondary
---CONTENT---
B
`;
    expect(() =>
      buildArchitectV1DesiredEntries(draft({ roles: dupRoles })),
    ).toThrow(ArchitectV1FinalizationError);
    expect(() =>
      buildArchitectV1DesiredEntries(draft({ roles: dupRoles })),
    ).toThrow(/duplicate/i);
  });

  it("fails closed on unparseable roles with non-empty prose", () => {
    expect(() =>
      buildArchitectV1DesiredEntries(
        draft({ roles: "just freeform prose without ROLE blocks" }),
      ),
    ).toThrow(/unparseable|ROLE/i);
  });

  it("fails closed when any ROLE block is malformed or prose sits outside blocks", () => {
    expect(() =>
      buildArchitectV1DesiredEntries(
        draft({
          roles: `${ROLES}\n---ROLE---\ntier: minor\n---CONTENT---\nmissing name`,
        }),
      ),
    ).toThrow(/preserved 3 of 4|ROLE/i);

    expect(() =>
      buildArchitectV1DesiredEntries(
        draft({ roles: `unmarked preamble\n${ROLES}` }),
      ),
    ).toThrow(/outside|ROLE/i);
  });

  it("maps an unknown or absent legacy tier to mentioned", () => {
    const entries = buildArchitectV1DesiredEntries(
      draft({
        roles: `---ROLE---\nname: 路过客\ntier: cameo\n---CONTENT---\n只被提及。\n`,
      }),
    );
    const character = entries.find((entry) => entry.kind === "character")!;
    if (character.kind === "character") {
      expect(character.data.role).toBe("mentioned");
    }
  });

  it("does not capture a top-level behavioralConstraints field", () => {
    const rules = `protagonist:\n  name: 沈砚\nbehavioralConstraints: [错误约束]\n`;
    expect(extractProtagonistBehavioralConstraints(rules)).toEqual([]);
  });

  it("fails closed on malformed hooks table", () => {
    expect(() =>
      buildArchitectV1DesiredEntries(
        draft({ pendingHooks: "not a hooks table at all" }),
      ),
    ).toThrow();
  });

  it("carries legacyKeys on characters and rules", () => {
    const entries = buildArchitectV1DesiredEntries(draft());
    const shen = entries.find((e) => e.name === "沈砚")!;
    expect(shen.legacyKeys).toEqual(
      expect.arrayContaining([expect.stringContaining("roles:")]),
    );
    const rule = entries.find((e) => e.kind === "world_rule")!;
    expect(rule.legacyKeys).toContain("bookRules");
  });
});
