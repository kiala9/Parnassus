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

  // ── RETIRE-b P7 B1: V2 books never populate the legacy mirror ──────────────
  it("V2 hydrate never projects the legacy roles/bookRules/rawPendingHooks mirror or seeds hooks", () => {
    // Draft still carries prose + a pending-hooks table (e.g. a Codex projection
    // or stale content); V2 must ignore all of it for the mirror + hook seed.
    const draft = { ...DRAFT, pendingHooks: HOOK_TABLE };
    const out = hydrateRuntimeState({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: draft,
      bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
      foundationVersion: 2,
    });

    expect(out.bookBible.storyFrame).toBe(draft.storyFrame);
    expect(out.bookBible.volumeMap).toBe(draft.volumeMap);
    expect(out.bookBible.roles).toBe("");
    expect(out.bookBible.bookRules).toBe("");
    expect(out.bookBible.rawPendingHooks).toBe("");
    expect(out.hooks).toEqual([]);
  });

  it("V2 reopen CLEARS a stale pre-P7 mirror already persisted in truth", () => {
    // A pre-P7 V2 snapshot on disk still carries the legacy prose + seeded hook.
    const seeded = hydrateRuntimeState({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: { ...DRAFT, pendingHooks: HOOK_TABLE },
      bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
      // Simulate the OLD (V1-style) hydrate that populated the mirror.
      foundationVersion: 1,
    });
    expect(seeded.bookBible.roles).not.toBe("");
    expect(seeded.hooks).toHaveLength(1);

    // Reopening the same book as V2 must overwrite the legacy prose mirror with
    // empty strings — the cleared form is what the next snapshot emission will
    // persist. The mirror is the three bookBible prose fields ONLY.
    //
    // G-DEFER (bozo P7 data-layer ruling, luna concur): V2 hydrate does not
    // re-seed hooks AND deliberately does NOT purge runtime state.hooks. For V2
    // books state.hooks is a derived Codex-projection cache, not generation
    // truth — Pipeline.compose overwrites the Composer readModel with the Codex
    // projection and buildNarrativeReadModel projects hooks from Codex (runtime
    // hooks serve only as an ordering/identity baseline). Legacy vs projected
    // rows are structurally indistinguishable on reopen, so a blind array purge
    // would risk dropping valid Codex rows; the deliberate defer keeps them
    // until the next projection. Hence H001 below survives this reopen.
    const cleared = hydrateRuntimeState({
      truth: seeded,
      chapter: 0,
      bookBibleDraft: { ...DRAFT, pendingHooks: HOOK_TABLE },
      bookBibleCreatedAt: "2099-01-01T00:00:00.000Z",
      foundationVersion: 2,
    });

    expect(cleared.bookBible.roles).toBe("");
    expect(cleared.bookBible.bookRules).toBe("");
    expect(cleared.bookBible.rawPendingHooks).toBe("");
    // G-DEFER: state.hooks is NOT purged — the pre-seeded row survives the
    // reopen (it is a derived cache the next Codex projection will refresh).
    expect(cleared.hooks.some((h) => h.id === "H001")).toBe(true);
    // Canonical createdAt is still preserved across the re-projection.
    expect(cleared.bookBible.createdAt).toBe("2026-07-20T01:02:03.004Z");
  });

  it("V2 hydrate is deterministic once the mirror is already cleared", () => {
    const first = hydrateRuntimeState({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: { ...DRAFT, pendingHooks: HOOK_TABLE },
      bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
      foundationVersion: 2,
    });
    const second = hydrateRuntimeState({
      truth: first,
      chapter: 0,
      bookBibleDraft: { ...DRAFT, pendingHooks: HOOK_TABLE },
      bookBibleCreatedAt: "2099-01-01T00:00:00.000Z",
      foundationVersion: 2,
    });

    expect(second).toEqual(first);
    expect(second.bookBible.createdAt).toBe("2026-07-20T01:02:03.004Z");
  });

  it("V2 no-draft reopen/cache-refresh CLEARS a stale mirror without a draft to project", () => {
    // BookManager permits a final draft to be absent (cache refresh, or a book
    // whose final draft was not loaded). A pre-P7 V2 snapshot on disk still
    // carries the legacy prose — hydration must clear it even with no draft.
    const stale = {
      ...emptyRuntimeState(),
      bookBible: {
        storyFrame: "V2 frame",
        volumeMap: "V2 map",
        roles: "STALE_ROLES",
        bookRules: "STALE_RULES",
        rawPendingHooks: "STALE_HOOKS_TABLE",
        createdAt: "2026-07-20T01:02:03.004Z",
      },
    };

    const out = hydrateRuntimeState({
      truth: stale,
      chapter: 0,
      // no bookBibleDraft
      foundationVersion: 2,
    });

    expect(out.bookBible.roles).toBe("");
    expect(out.bookBible.bookRules).toBe("");
    expect(out.bookBible.rawPendingHooks).toBe("");
    // storyFrame/volumeMap/createdAt are left as-is (nothing to re-project).
    expect(out.bookBible.storyFrame).toBe("V2 frame");
    expect(out.bookBible.createdAt).toBe("2026-07-20T01:02:03.004Z");
  });

  it("V1 no-draft hydrate leaves the mirror untouched (no clear without a draft)", () => {
    const truth = {
      ...emptyRuntimeState(),
      bookBible: {
        storyFrame: "f",
        volumeMap: "m",
        roles: "V1_ROLES",
        bookRules: "V1_RULES",
        rawPendingHooks: "V1_HOOKS",
        createdAt: "2026-07-20T01:02:03.004Z",
      },
    };

    const out = hydrateRuntimeState({ truth, chapter: 0 });

    expect(out.bookBible.roles).toBe("V1_ROLES");
    expect(out.bookBible.bookRules).toBe("V1_RULES");
    expect(out.bookBible.rawPendingHooks).toBe("V1_HOOKS");
  });

  it("V1 (unversioned) hydrate still populates the mirror — the default is untouched", () => {
    const draft = { ...DRAFT, pendingHooks: HOOK_TABLE };
    const out = hydrateRuntimeState({
      truth: emptyRuntimeState(),
      chapter: 0,
      bookBibleDraft: draft,
      bookBibleCreatedAt: "2026-07-20T01:02:03.004Z",
      // foundationVersion omitted ⇒ V1
    });

    expect(out.bookBible.roles).toBe(draft.roles);
    expect(out.bookBible.bookRules).toBe(draft.bookRules);
    expect(out.hooks).toHaveLength(1);
  });
});
