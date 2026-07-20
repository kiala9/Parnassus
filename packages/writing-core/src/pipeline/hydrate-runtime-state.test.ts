import { describe, expect, it } from "vitest";
import { emptyRuntimeState } from "@muses/writing-contracts";
import { hydrateRuntimeState, type RuntimeBookBibleDraft } from "./hydrate-runtime-state.js";

const DRAFT: RuntimeBookBibleDraft = {
  storyFrame: "主题与冲突",
  volumeMap: "第一卷",
  roles: "林秋：主角",
  bookRules: "不可复活",
  pendingHooks: "",
};

const HOOK_TABLE = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 门上的红点 | mystery | planted | 0 | 0 | 揭示红点含义 | mid-arc | true | 起手即埋 |`;

describe("hydrateRuntimeState", () => {
  it("projects a Chapter 0 final draft with its durable timestamp", () => {
    const out = hydrateRuntimeState({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: DRAFT,
      bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
    });

    expect(out.bookBible).toMatchObject({
      storyFrame: DRAFT.storyFrame,
      volumeMap: DRAFT.volumeMap,
      roles: DRAFT.roles,
      bookRules: DRAFT.bookRules,
      rawPendingHooks: "",
      createdAt: "2026-07-20T01:02:03.004Z",
    });
    expect(out.hooks).toEqual([]);
  });

  it("is deterministic for matching truth and preserves the canonical createdAt", () => {
    const first = hydrateRuntimeState({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: DRAFT,
      bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
    });
    const second = hydrateRuntimeState({
      truth: first,
      chapter: 0,
      bookBibleDraft: DRAFT,
      bookBibleCreatedAt: "2099-01-01T00:00:00.000Z",
    });

    expect(second).toEqual(first);
    expect(second.bookBible.createdAt).toBe("2026-07-20T01:02:03.004Z");
  });

  it("rejects malformed snapshot truth and illegal blank-book late hydration", () => {
    expect(() =>
      hydrateRuntimeState({
        truth: { broken: true },
        chapter: 0,
      }),
    ).toThrow(/RuntimeStateSchema/);
    expect(() =>
      hydrateRuntimeState({
        truth: emptyRuntimeState(),
        chapter: 2,
        bookBibleDraft: DRAFT,
        bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
      }),
    ).toThrow(/chapter 2|locked|blank-book/i);
    expect(() =>
      hydrateRuntimeState({
        truth: emptyRuntimeState(),
        chapter: 2,
        bookBibleDraft: {
          storyFrame: "",
          volumeMap: "",
          roles: "",
          bookRules: "",
          pendingHooks: "",
        },
        bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
      }),
    ).toThrow(/chapter 2|locked|blank-book/i);
  });

  it("repairs missing derived hooks even when the raw BookBible already matches", () => {
    const draft = { ...DRAFT, pendingHooks: HOOK_TABLE };
    const hydrated = hydrateRuntimeState({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: draft,
      bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
    });
    const withoutHooks = { ...hydrated, hooks: [] };

    const repaired = hydrateRuntimeState({
      truth: withoutHooks,
      chapter: 0,
      bookBibleDraft: draft,
      bookBibleCreatedAt: "2099-01-01T00:00:00.000Z",
    });

    expect(repaired.hooks).toHaveLength(1);
    expect(repaired.hooks[0]).toMatchObject({
      id: "H001",
      description: "门上的红点",
      status: "planted",
    });
    expect(repaired.bookBible.createdAt).toBe("2026-07-20T01:02:03.004Z");
  });

  it("replaces stale seed hooks with system-hydrate provenance and preserves unrelated hooks", () => {
    const draft = { ...DRAFT, pendingHooks: HOOK_TABLE };
    const hydrated = hydrateRuntimeState({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: draft,
      bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
    });
    const stale = {
      ...hydrated,
      hooks: [
        { ...hydrated.hooks[0]!, description: "stale" },
        { ...hydrated.hooks[0]!, id: "H999", description: "unrelated" },
      ],
      provenance: {},
    };

    const repaired = hydrateRuntimeState({
      truth: stale,
      chapter: 0,
      bookBibleDraft: draft,
      bookBibleCreatedAt: "2099-01-01T00:00:00.000Z",
    });

    expect(repaired.hooks.find((hook) => hook.id === "H001")?.description).toBe("门上的红点");
    expect(repaired.hooks.find((hook) => hook.id === "H999")?.description).toBe("unrelated");
    expect(repaired.provenance["hooks/H001"]).toEqual({
      agent: "architect",
      promptVersion: "0.0.1",
      model: "system-hydrate",
      chapter: 0,
    });
  });

  it("repairs a missing createdAt without replacing an existing canonical timestamp", () => {
    const hydrated = hydrateRuntimeState({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: DRAFT,
      bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
    });
    const missingTimestamp = {
      ...hydrated,
      bookBible: { ...hydrated.bookBible, createdAt: undefined },
    };

    const repaired = hydrateRuntimeState({
      truth: missingTimestamp,
      chapter: 0,
      bookBibleDraft: DRAFT,
      bookBibleCreatedAt: "2099-01-01T00:00:00.000Z",
    });

    expect(repaired.bookBible.createdAt).toBe("2099-01-01T00:00:00.000Z");
  });

  it("rejects a non-durable draft timestamp before returning hydrated truth", () => {
    expect(() =>
      hydrateRuntimeState({
        truth: emptyRuntimeState(),
        chapter: 0,
        bookBibleDraft: DRAFT,
        bookBibleCreatedAt: "",
      }),
    ).toThrow(/bookBibleCreatedAt.*non-empty/);
  });
});
