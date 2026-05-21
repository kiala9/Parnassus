import { describe, expect, it } from "vitest";
import {
  emptyRuntimeState,
  type Hook,
  type Character,
  type RuntimeState,
  type RuntimeStateDelta,
} from "@muses/writing-contracts";
import { generateDiffView } from "./diff-generator.js";
import { applyDelta } from "./apply-delta.js";

function makeHook(overrides: Partial<Hook> = {}): Hook {
  return {
    id: "H001",
    description: "test hook",
    status: "planted",
    type: "mystery",
    startChapter: 1,
    lastAdvancedChapter: 1,
    expectedPayoff: "test payoff",
    payoffTiming: "mid-arc",
    promoted: false,
    coreHook: false,
    dependsOn: [],
    ...overrides,
  };
}

function makeCharacter(overrides: Partial<Character> = {}): Character {
  return {
    id: "lin-qiu",
    name: "林秋",
    role: "protagonist",
    tags: [],
    knownInfo: [],
    unknownInfo: [],
    ...overrides,
  };
}

describe("generateDiffView", () => {
  it("renders an empty delta as headers only", () => {
    const delta: RuntimeStateDelta = {
      chapter: 1,
      summaryAppends: [],
      notes: [],
    };
    const view = generateDiffView(emptyRuntimeState(), delta);
    expect(view.line).toContain("Chapter 1 state changes");
    expect(view.table).toContain("| 区块 |");
    expect(view.yamlPatch).toContain("chapter: 1");
  });

  it("renders character upsert (new)", () => {
    const delta: RuntimeStateDelta = {
      chapter: 1,
      characterOps: {
        upsert: [makeCharacter({ currentLocation: "杂役院" })],
        remove: [],
      },
      summaryAppends: [],
      notes: [],
    };
    const view = generateDiffView(emptyRuntimeState(), delta);
    expect(view.line).toContain("character/lin-qiu (new)");
    expect(view.line).toContain("+ currentLocation: 杂役院");
    expect(view.table).toContain("| character | new | lin-qiu |");
    expect(view.yamlPatch).toContain("upsert: [lin-qiu]");
  });

  it("renders hook advance (update)", () => {
    const oldHook = makeHook({
      id: "H007",
      status: "planted",
      lastAdvancedChapter: 9,
    });
    const newHook = makeHook({
      id: "H007",
      status: "pressured",
      lastAdvancedChapter: 12,
    });
    const current: RuntimeState = {
      ...emptyRuntimeState(),
      hooks: [oldHook],
    };
    const delta: RuntimeStateDelta = {
      chapter: 12,
      hookOps: { upsert: [newHook], mention: [], resolve: [], defer: [] },
      summaryAppends: [],
      notes: [],
    };
    const view = generateDiffView(current, delta);
    expect(view.line).toContain("hook/H007 (update)");
    expect(view.line).toContain("- status: planted");
    expect(view.line).toContain("+ status: pressured");
    expect(view.line).toContain("- lastAdvancedChapter: 9");
    expect(view.line).toContain("+ lastAdvancedChapter: 12");
    expect(view.table).toContain("planted→pressured");
  });

  it("renders hook resolve and defer", () => {
    const delta: RuntimeStateDelta = {
      chapter: 12,
      hookOps: { upsert: [], mention: [], resolve: ["H003"], defer: ["H009"] },
      summaryAppends: [],
      notes: [],
    };
    const view = generateDiffView(emptyRuntimeState(), delta);
    expect(view.line).toContain("hook/H003 (resolve)");
    expect(view.line).toContain("hook/H009 (defer)");
    expect(view.yamlPatch).toContain("resolve: [H003]");
    expect(view.yamlPatch).toContain("defer: [H009]");
  });

  it("notes mention without status change", () => {
    const delta: RuntimeStateDelta = {
      chapter: 5,
      hookOps: { upsert: [], mention: ["H001"], resolve: [], defer: [] },
      summaryAppends: [],
      notes: [],
    };
    const view = generateDiffView(emptyRuntimeState(), delta);
    expect(view.line).toContain("hook/H001 (mention, no advance)");
  });

  it("includes notes section when delta has notes", () => {
    const delta: RuntimeStateDelta = {
      chapter: 1,
      summaryAppends: [],
      notes: ["test note one", "test note two"],
    };
    const view = generateDiffView(emptyRuntimeState(), delta);
    expect(view.line).toContain("@@ notes @@");
    expect(view.line).toContain("+ test note one");
  });
});

describe("applyDelta", () => {
  it("does not mutate input state", () => {
    const before = emptyRuntimeState();
    const delta: RuntimeStateDelta = {
      chapter: 1,
      worldClockPatch: { currentChapter: 1 },
      summaryAppends: [],
      notes: [],
    };
    const after = applyDelta(before, delta);
    expect(before.worldClock.currentChapter).toBe(0);
    expect(after.worldClock.currentChapter).toBe(1);
  });

  it("upserts new characters and updates existing ones", () => {
    const initial: RuntimeState = {
      ...emptyRuntimeState(),
      characters: [makeCharacter({ id: "old", name: "旧" })],
    };
    const delta: RuntimeStateDelta = {
      chapter: 1,
      characterOps: {
        upsert: [
          makeCharacter({ id: "old", name: "旧改名" }),
          makeCharacter({ id: "new", name: "新" }),
        ],
        remove: [],
      },
      summaryAppends: [],
      notes: [],
    };
    const after = applyDelta(initial, delta);
    expect(after.characters).toHaveLength(2);
    expect(after.characters.find((c) => c.id === "old")?.name).toBe("旧改名");
    expect(after.characters.find((c) => c.id === "new")?.name).toBe("新");
  });

  it("removes characters", () => {
    const initial: RuntimeState = {
      ...emptyRuntimeState(),
      characters: [makeCharacter({ id: "a" }), makeCharacter({ id: "b" })],
    };
    const delta: RuntimeStateDelta = {
      chapter: 1,
      characterOps: { upsert: [], remove: ["a"] },
      summaryAppends: [],
      notes: [],
    };
    const after = applyDelta(initial, delta);
    expect(after.characters).toHaveLength(1);
    expect(after.characters[0]?.id).toBe("b");
  });

  it("resolves and defers existing hooks", () => {
    const initial: RuntimeState = {
      ...emptyRuntimeState(),
      hooks: [
        makeHook({ id: "H1" }),
        makeHook({ id: "H2" }),
        makeHook({ id: "H3" }),
      ],
    };
    const delta: RuntimeStateDelta = {
      chapter: 12,
      hookOps: {
        upsert: [],
        mention: ["H2"],
        resolve: ["H1"],
        defer: ["H3"],
      },
      summaryAppends: [],
      notes: [],
    };
    const after = applyDelta(initial, delta);
    expect(after.hooks.find((h) => h.id === "H1")?.status).toBe("resolved");
    expect(after.hooks.find((h) => h.id === "H2")?.status).toBe("planted"); // mention unchanged
    expect(after.hooks.find((h) => h.id === "H3")?.status).toBe("deferred");
  });

  it("appends new summaries and replaces same-chapter summaries", () => {
    const initial: RuntimeState = {
      ...emptyRuntimeState(),
      summaries: [
        {
          chapter: 1,
          title: "旧标题",
          characters: [],
          events: "旧事件",
        },
      ],
    };
    const delta: RuntimeStateDelta = {
      chapter: 1,
      summaryAppends: [
        { chapter: 1, title: "新标题", characters: [], events: "新事件" },
        { chapter: 2, title: "第二章", characters: [], events: "新章" },
      ],
      notes: [],
    };
    const after = applyDelta(initial, delta);
    expect(after.summaries).toHaveLength(2);
    expect(after.summaries.find((s) => s.chapter === 1)?.title).toBe("新标题");
    expect(after.summaries.find((s) => s.chapter === 2)?.title).toBe("第二章");
  });
});
