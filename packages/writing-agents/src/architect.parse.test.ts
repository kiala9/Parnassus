import { describe, expect, it } from "vitest";
import {
  encodeStoryFrameDocumentV2,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from "@muses/writing-formats";
import type { StoryFrameDocumentV2 } from "@muses/writing-contracts";
import {
  ArchitectAgent,
  collectSectionMarkers,
  isArchitectOutputV2,
} from "./architect.js";
import { openingContractParams } from "./architect.tool-fixtures.js";

/** Expose protected parseResponse for focused tests. */
class ParseProbe extends ArchitectAgent {
  parse(raw: string, foundationVersion?: 1 | 2) {
    return this.parseResponse(
      raw,
      {
        bookTitle: "测",
        genre: "仙侠",
        platform: "起点",
        targetChapters: 100,
        chapterWordCount: 3000,
        ...(foundationVersion !== undefined ? { foundationVersion } : {}),
      },
      {
        bookId: "b",
        stage: "architecting",
        chapter: 0,
        route: { provider: "mock", model: "m" },
        runtime: {} as never,
      },
    );
  }
}

const storyFrameDoc: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: "theme_tone",
      theme: "成长",
      tone: "冷峻",
      emotionalPromise: "破局",
      protagonistDirection: "直面",
    },
    {
      id: "conflict_stakes",
      coreConflict: "灭门",
      stakes: "身家",
      protagonistEntryId: "codex:character:shen",
      opponentEntryIds: ["codex:character:wang", "codex:character:li"],
    },
    { id: "stage_layers", frontstage: "江湖", backstage: "朝堂" },
    {
      id: "ending_objective",
      finalImage: "雪",
      objective: "真相公开",
    },
  ],
};

function v2StoryFrameBody(
  document: StoryFrameDocumentV2 = storyFrameDoc,
  encoded = encodeStoryFrameDocumentV2(document),
): string {
  return encoded;
}

function major(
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
      contrastDetail: "反差",
      motivation: { surface: "面", hidden: "隐" },
      weaknesses: ["弱"],
      blindSpots: ["盲"],
      quirkAllowlist: ["咬唇"],
      signatureTics: ["轻叩"],
      voice: { sentenceLength: "short" as const },
      growthArc: {
        initialFlaw: "f",
        currentStage: "denial",
        milestoneChapters: [],
      },
      behavioralConstraints: ["锁"],
      knownInfo: [] as string[],
      unknownInfo: [] as string[],
    },
  };
}

const volumeMap = `---VOLUME---
id: V001
title: 起
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---VOLUME---
id: V002
title: 承
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---VOLUME---
id: V003
title: 转
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---VOLUME---
id: V004
title: 合
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---VOLUME---
id: V005
title: 终
---THEME---
主题
---EMOTIONAL_ARC---
升
---OBJECTIVE---
目标
---KEY_RESULTS---
1. a
2. b
3. c
---BRIDGE_PROMISE---
桥
---IRREVERSIBLE_EVENT---
不可逆
---END_VOLUME---

---PACING_PRINCIPLES---
1. p1
2. p2
3. p3
4. p4
5. p5
6. p6
---END_VOLUME_MAP---
`;

const hooks = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 灭门真凶 | mystery | planted | 0 | 0 | 揭开 | slow-burn | true |  |
| H002 | 旧剑 | promise | planted | 0 | 0 | 重铸 | mid-arc | false |  |
| H003 | 债 | debt | planted | 0 | 0 | 还清 | near-term | false |  |
`;
const openingContract = JSON.stringify(openingContractParams, null, 2);

function validCodex(): ReturnType<typeof major>[] {
  return [
    major("codex:character:shen", "沈砚", "protagonist"),
    major("codex:character:wang", "王长老", "antagonist"),
    major("codex:character:li", "李捕头", "ally"),
  ];
}

/** V2 section body: bare JSON array only (no markdown fences). */
function validV2Raw(codex: ReturnType<typeof major>[] = validCodex()): string {
  return [
    "=== SECTION: story_frame ===",
    v2StoryFrameBody(),
    "=== SECTION: volume_map ===",
    volumeMap,
    "=== SECTION: codex_entries ===",
    JSON.stringify(codex, null, 2),
    "=== SECTION: pending_hooks ===",
    hooks,
    "=== SECTION: opening_contract ===",
    openingContract,
  ].join("\n");
}

describe("ArchitectAgent parse V1/V2", () => {
  const probe = new ParseProbe();

  it("V1 keeps five-section parser and field names", () => {
    const raw = [
      "=== SECTION: story_frame ===",
      "frame prose",
      "=== SECTION: volume_map ===",
      "volumes",
      "=== SECTION: roles ===",
      "roles prose",
      "=== SECTION: book_rules ===",
      "rules",
      "=== SECTION: pending_hooks ===",
      "hooks",
    ].join("\n");
    const out = probe.parse(raw, 1);
    expect(out.foundationVersion).toBeUndefined();
    expect(out.storyFrame).toBe("frame prose");
    expect(out.roles).toBe("roles prose");
    expect(out.bookRules).toBe("rules");
    expect(isArchitectOutputV2(out)).toBe(false);
  });

  it("omitted foundationVersion remains undiscriminated V1-compatible", () => {
    const raw = [
      "=== SECTION: story_frame ===",
      "frame prose",
      "=== SECTION: volume_map ===",
      "volumes",
      "=== SECTION: roles ===",
      "roles prose",
      "=== SECTION: book_rules ===",
      "rules",
      "=== SECTION: pending_hooks ===",
      "hooks",
    ].join("\n");
    const out = probe.parse(raw);
    expect(out.foundationVersion).toBeUndefined();
    expect(Object.keys(out)).not.toContain("foundationVersion");
  });

  it("V1 tolerates extra SECTION markers (no strict layout)", () => {
    const raw = [
      "=== SECTION: story_frame ===",
      "frame prose",
      "=== SECTION: volume_map ===",
      "volumes",
      "=== SECTION: roles ===",
      "roles prose",
      "=== SECTION: book_rules ===",
      "rules",
      "=== SECTION: pending_hooks ===",
      "hooks",
      "=== SECTION: extra_noise ===",
      "ignored by extractSection",
    ].join("\n");
    const out = probe.parse(raw, 1);
    expect(out.foundationVersion).toBeUndefined();
    expect(out.roles).toBe("roles prose");
  });

  it("V1 missing section still fails", () => {
    expect(() =>
      probe.parse(
        [
          "=== SECTION: story_frame ===",
          "f",
          "=== SECTION: volume_map ===",
          "v",
          "=== SECTION: roles ===",
          "r",
          "=== SECTION: pending_hooks ===",
          "h",
        ].join("\n"),
        1,
      ),
    ).toThrow(/book_rules/);
  });

  it("explicit V2 returns typed codex + storyFrameDocument + draft", () => {
    const out = probe.parse(validV2Raw(), 2);
    expect(out.foundationVersion).toBe(2);
    expect(isArchitectOutputV2(out)).toBe(true);
    if (isArchitectOutputV2(out)) {
      expect(out.codexEntries).toHaveLength(3);
      expect(out.storyFrameDocument.cards).toHaveLength(4);
      expect(out.draft.schemaVersion).toBe(2);
      expect(out.draft.story_frame).toBe(out.storyFrame);
      expect(out.draft.codex_entries).toEqual(out.codexEntries);
      // codec canonical (CARD/FIELD + DOC_END), not freeform prose drift
      expect(out.storyFrame).toContain("---CARD---");
      expect(out.storyFrame).toContain("---END_STORY_FRAME---");
      expect(out.storyFrame).toBe(encodeStoryFrameDocumentV2(out.storyFrameDocument));
      expect("roles" in out).toBe(false);
      expect("bookRules" in out).toBe(false);
    }
  });

  it("explicit V2 accepts CRLF section markers and codecs end to end", () => {
    const raw = validV2Raw().replace(/\n/g, "\r\n");
    const out = probe.parse(raw, 2);
    expect(isArchitectOutputV2(out)).toBe(true);
    if (isArchitectOutputV2(out)) {
      expect(out.codexEntries).toHaveLength(3);
      expect(out.storyFrameDocument.cards).toHaveLength(4);
      expect(out.rawResponse).toBe(raw);
    }
  });

  it("V2 final parse enforces Architect volume and initial Hook invariants", () => {
    const shortVolume = serializeVolumeMapDocument({
      volumes: [
        {
          id: "V001",
          title: "卷一",
          theme: "主题",
          emotionalArc: "升",
          objective: "目标",
          keyResults: ["only-one"],
          bridgePromise: "桥",
          irreversibleEvent: "不可逆",
        },
      ],
      pacingPrinciples: ["only-one"],
    });
    expect(() => probe.parse(validV2Raw().replace(volumeMap, shortVolume), 2)).toThrow(
      /exactly 5 volumes/,
    );

    const hookRows = [
      {
        id: "H001",
        description: "一",
        type: "mystery",
        status: "planted" as const,
        startChapter: 0,
        lastAdvancedChapter: 0,
        expectedPayoff: "一",
        payoffTiming: "slow-burn" as const,
        coreHook: true,
        notes: "",
      },
      {
        id: "H002",
        description: "二",
        type: "promise",
        status: "planted" as const,
        startChapter: 0,
        lastAdvancedChapter: 0,
        expectedPayoff: "二",
        payoffTiming: "mid-arc" as const,
        coreHook: false,
        notes: "",
      },
      {
        id: "H003",
        description: "三",
        type: "debt",
        status: "planted" as const,
        startChapter: 0,
        lastAdvancedChapter: 0,
        expectedPayoff: "三",
        payoffTiming: "near-term" as const,
        coreHook: false,
        notes: "",
      },
    ];
    const oneHook = serializeHookDocument(hookRows.slice(0, 1));
    expect(() => probe.parse(validV2Raw().replace(hooks, oneHook), 2)).toThrow(
      /at least 3 hooks/,
    );
    const nonzeroHooks = serializeHookDocument([
      { ...hookRows[0]!, startChapter: 7, lastAdvancedChapter: 9 },
      hookRows[1]!,
      hookRows[2]!,
    ]);
    expect(() => probe.parse(validV2Raw().replace(hooks, nonzeroHooks), 2)).toThrow(
      /startChapter=0 and lastAdvanced=0/,
    );
  });

  it("V2 rejects extra / duplicate / out-of-order SECTIONs", () => {
    const good = validV2Raw();
    expect(() =>
      probe.parse(good + "\n=== SECTION: roles ===\nnope\n", 2),
    ).toThrow(/unexpected SECTION: roles/);
    expect(() =>
      probe.parse(
        good.replace(
          "=== SECTION: pending_hooks ===",
          "=== SECTION: codex_entries ===\n[]\n=== SECTION: pending_hooks ===",
        ),
        2,
      ),
    ).toThrow(/duplicate SECTION: codex_entries/);
    const swapped = [
      "=== SECTION: volume_map ===",
      volumeMap,
      "=== SECTION: story_frame ===",
      v2StoryFrameBody(),
      "=== SECTION: codex_entries ===",
      JSON.stringify(validCodex()),
      "=== SECTION: pending_hooks ===",
      hooks,
      "=== SECTION: opening_contract ===",
      openingContract,
    ].join("\n");
    expect(() => probe.parse(swapped, 2)).toThrow(/SECTION order/);
  });

  it("V2 rejects Unicode / hyphenated unknown SECTION markers", () => {
    const unicodeExtra =
      validV2Raw() + "\n=== SECTION: 角色 ===\nshould not be ignored\n";
    expect(() => probe.parse(unicodeExtra, 2)).toThrow(/unexpected SECTION: 角色/);

    const hyphenExtra =
      validV2Raw() + "\n=== SECTION: my-extra-section ===\nnope\n";
    expect(() => probe.parse(hyphenExtra, 2)).toThrow(
      /unexpected SECTION: my-extra-section/,
    );
  });

  it("collectSectionMarkers only counts standalone lines (ignores inline lookalikes)", () => {
    expect(
      collectSectionMarkers(
        'prose with === SECTION: inline === in the middle\n=== SECTION: story_frame ===\nok\n',
      ),
    ).toEqual(["story_frame"]);

    // JSON-ish quoted line must not count (quote before ===)
    expect(
      collectSectionMarkers(
        '=== SECTION: volume_map ===\n' +
          '    "=== SECTION: fake ==="\n' +
          "=== SECTION: codex_entries ===\n[]\n",
      ),
    ).toEqual(["volume_map", "codex_entries"]);

    expect(collectSectionMarkers("=== SECTION: 角色 ===\nbody\n")).toEqual([
      "角色",
    ]);
    expect(collectSectionMarkers("=== SECTION: my-extra ===\n")).toEqual([
      "my-extra",
    ]);
  });

  it("V2 rejects mid-document preamble-style noise before first standalone SECTION", () => {
    const midSentence =
      'note: see "=== SECTION: noise ===" in docs\n' + validV2Raw();
    expect(() => probe.parse(midSentence, 2)).toThrow(/preamble/);
  });

  it("V2 extract ignores inline SECTION: volume_map lookalike (does not hijack real section)", () => {
    // Poison story_frame body with a mid-line known-section lookalike.
    // base extractSection would match it; extractV2Section must not.
    const poisonedSf = encodeStoryFrameDocumentV2(storyFrameDoc).replace(
      "成长",
      "成长 before === SECTION: volume_map === hijack-payload",
    );
    const raw = [
      "=== SECTION: story_frame ===",
      v2StoryFrameBody(storyFrameDoc, poisonedSf),
      "=== SECTION: volume_map ===",
      volumeMap,
      "=== SECTION: codex_entries ===",
      JSON.stringify(validCodex()),
      "=== SECTION: pending_hooks ===",
      hooks,
      "=== SECTION: opening_contract ===",
      openingContract,
    ].join("\n");
    const out = probe.parse(raw, 2);
    expect(out.foundationVersion).toBe(2);
    expect(out.volumeMap).toContain("---VOLUME---");
    expect(out.volumeMap).toContain("V001");
    expect(out.volumeMap).not.toContain("hijack-payload");
    // story_frame still parsed (lookalike lived inside a field body)
    if (isArchitectOutputV2(out)) {
      expect(out.storyFrameDocument.cards).toHaveLength(4);
    }
  });

  it("V2 rejects non-empty preamble before first SECTION", () => {
    const withPreamble =
      "Here is an explanation before output.\n\n" + validV2Raw();
    expect(() => probe.parse(withPreamble, 2)).toThrow(/preamble/);
  });

  it("V2 rejects non-contract trailing after opening_contract", () => {
    // Trailing freeform is absorbed into the last JSON body and must reject.
    const withTrailing =
      validV2Raw() + "\n\nExtra prose after the hook table that is not contract.\n";
    expect(() => probe.parse(withTrailing, 2)).toThrow(
      /opening_contract|JSON|unmarked/i,
    );
  });

  it("V1 still tolerates preamble (no strict layout)", () => {
    const raw = [
      "开场说明忽略",
      "=== SECTION: story_frame ===",
      "frame prose",
      "=== SECTION: volume_map ===",
      "volumes",
      "=== SECTION: roles ===",
      "roles prose",
      "=== SECTION: book_rules ===",
      "rules",
      "=== SECTION: pending_hooks ===",
      "hooks",
    ].join("\n");
    const out = probe.parse(raw, 1);
    expect(out.foundationVersion).toBeUndefined();
    expect(out.storyFrame).toBe("frame prose");
  });

  it("V2 rejects any markdown fence for codex_entries (including ```json)", () => {
    const fenced = [
      "=== SECTION: story_frame ===",
      v2StoryFrameBody(),
      "=== SECTION: volume_map ===",
      volumeMap,
      "=== SECTION: codex_entries ===",
      "```json",
      JSON.stringify(validCodex(), null, 2),
      "```",
      "=== SECTION: pending_hooks ===",
      hooks,
      "=== SECTION: opening_contract ===",
      openingContract,
    ].join("\n");
    expect(() => probe.parse(fenced, 2)).toThrow(/bare JSON array|markdown code fences/);

    const textFence = [
      "=== SECTION: story_frame ===",
      v2StoryFrameBody(),
      "=== SECTION: volume_map ===",
      volumeMap,
      "=== SECTION: codex_entries ===",
      "```text\n[]\n```",
      "=== SECTION: pending_hooks ===",
      hooks,
      "=== SECTION: opening_contract ===",
      openingContract,
    ].join("\n");
    expect(() => probe.parse(textFence, 2)).toThrow(/bare JSON array|markdown code fences/);
  });

  it("V2 rejects incomplete story_frame", () => {
    const raw = validV2Raw().replace("---END_STORY_FRAME---\n", "");
    expect(() => probe.parse(raw, 2)).toThrow(/story_frame/);
  });

  it("V2 rejects non-JSON codex_entries", () => {
    const raw = [
      "=== SECTION: story_frame ===",
      v2StoryFrameBody(),
      "=== SECTION: volume_map ===",
      volumeMap,
      "=== SECTION: codex_entries ===",
      "not-json",
      "=== SECTION: pending_hooks ===",
      hooks,
      "=== SECTION: opening_contract ===",
      openingContract,
    ].join("\n");
    expect(() => probe.parse(raw, 2)).toThrow(/codex_entries/);
  });

  it("V2 rejects missing codex_entries section", () => {
    const raw = [
      "=== SECTION: story_frame ===",
      v2StoryFrameBody(),
      "=== SECTION: volume_map ===",
      volumeMap,
      "=== SECTION: pending_hooks ===",
      hooks,
      "=== SECTION: opening_contract ===",
      openingContract,
    ].join("\n");
    expect(() => probe.parse(raw, 2)).toThrow(/codex_entries/);
  });

  it("V2 rejects unresolved story frame refs at final validation", () => {
    const badDoc: StoryFrameDocumentV2 = {
      ...storyFrameDoc,
      cards: [
        storyFrameDoc.cards[0]!,
        {
          id: "conflict_stakes",
          coreConflict: "x",
          stakes: "y",
          protagonistEntryId: "codex:character:ghost",
          opponentEntryIds: ["codex:character:wang", "codex:character:li"],
        },
        storyFrameDoc.cards[2]!,
        storyFrameDoc.cards[3]!,
      ],
    };
    const raw = [
      "=== SECTION: story_frame ===",
      v2StoryFrameBody(badDoc),
      "=== SECTION: volume_map ===",
      volumeMap,
      "=== SECTION: codex_entries ===",
      JSON.stringify(validCodex()),
      "=== SECTION: pending_hooks ===",
      hooks,
      "=== SECTION: opening_contract ===",
      openingContract,
    ].join("\n");
    expect(() => probe.parse(raw, 2)).toThrow(/validation failed|protagonistEntryId/);
  });

  it("V2 rejects protagonist ref that is not character with role=protagonist", () => {
    // protagonistEntryId points at antagonist role
    const badRoleDoc: StoryFrameDocumentV2 = {
      ...storyFrameDoc,
      cards: [
        storyFrameDoc.cards[0]!,
        {
          id: "conflict_stakes",
          coreConflict: "x",
          stakes: "y",
          protagonistEntryId: "codex:character:wang",
          opponentEntryIds: ["codex:character:shen", "codex:character:li"],
        },
        storyFrameDoc.cards[2]!,
        storyFrameDoc.cards[3]!,
      ],
    };
    const rawRole = [
      "=== SECTION: story_frame ===",
      v2StoryFrameBody(badRoleDoc),
      "=== SECTION: volume_map ===",
      volumeMap,
      "=== SECTION: codex_entries ===",
      JSON.stringify(validCodex()),
      "=== SECTION: pending_hooks ===",
      hooks,
      "=== SECTION: opening_contract ===",
      openingContract,
    ].join("\n");
    expect(() => probe.parse(rawRole, 2)).toThrow(/role=protagonist/);

    // opponentEntryId points at world_rule (wrong kind)
    const codexWrongKind = [
      ...validCodex(),
      {
        id: "codex:world_rule:w1",
        kind: "world_rule" as const,
        name: "天道",
        data: {
          ruleType: "general" as const,
          scope: "universal" as const,
          constraints: ["不可逆"],
        },
      },
    ];
    const badKindDoc: StoryFrameDocumentV2 = {
      ...storyFrameDoc,
      cards: [
        storyFrameDoc.cards[0]!,
        {
          id: "conflict_stakes",
          coreConflict: "x",
          stakes: "y",
          protagonistEntryId: "codex:character:shen",
          opponentEntryIds: ["codex:character:wang", "codex:world_rule:w1"],
        },
        storyFrameDoc.cards[2]!,
        storyFrameDoc.cards[3]!,
      ],
    };
    const rawKind = [
      "=== SECTION: story_frame ===",
      v2StoryFrameBody(badKindDoc),
      "=== SECTION: volume_map ===",
      volumeMap,
      "=== SECTION: codex_entries ===",
      JSON.stringify(codexWrongKind),
      "=== SECTION: pending_hooks ===",
      hooks,
      "=== SECTION: opening_contract ===",
      openingContract,
    ].join("\n");
    expect(() => probe.parse(rawKind, 2)).toThrow(/kind=character/);
  });
});
