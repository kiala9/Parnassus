import { describe, expect, it } from "vitest";
import {
  CharacterSchema,
  CodexEntrySchema,
  emptyRuntimeState,
  HookSchema,
  SecretSchema,
  type CodexEntry,
  type RuntimeState,
} from "@muses/writing-contracts";
import { stableSlug } from "./architect-finalization-v1.js";
import {
  CODEX_MIGRATION_META_SCHEMA_VERSION,
  type CodexMigrationMeta,
} from "./codex-migration-meta.js";
import {
  buildSecretMigrationWinners,
  encodeJsonSafeForensic,
  fingerprintLegacyCodexRawState,
  fingerprintLegacyCodexSource,
  normalizeCodexCanonicalName,
  planLegacyCodexMigration,
  resolveMigrationTarget,
  stableJsonStringify,
} from "./legacy-codex-migration.js";
import { normalizeCodexEntityName } from "./reconciler-target-resolver.js";

const NOW = "2026-07-20T00:00:00.000Z";
const BOOK_ID = "book-mig-1";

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
`;

const BOOK_RULES = `---
version: "1.0"
protagonist:
  name: 沈砚
  behavioralConstraints: [不滥杀无辜]
genreLock:
  primary: 仙侠
prohibitions:
  - 禁止系统商城
---
`;

const HOOKS = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 灭门真凶 | mystery | planted | 0 | 0 | 揭开 | slow-burn | true |  |
`;

function v1State(overrides: Partial<RuntimeState> = {}): RuntimeState {
  const base = emptyRuntimeState();
  base.bookBible = {
    ...base.bookBible,
    storyFrame: "世界设定散文-不得进 Codex",
    volumeMap: "卷纲",
    roles: ROLES,
    bookRules: BOOK_RULES,
    rawPendingHooks: HOOKS,
  };
  return {
    ...base,
    ...overrides,
    bookBible: { ...base.bookBible, ...(overrides.bookBible ?? {}) },
  };
}

function entry(partial: Record<string, unknown>): CodexEntry {
  return CodexEntrySchema.parse({
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    status: "active",
    source: "manual",
    aliases: [],
    tags: [],
    legacyKeys: [],
    links: [],
    ...partial,
  });
}

function completeMetaFor(state: RuntimeState): CodexMigrationMeta {
  const fp = fingerprintLegacyCodexSource({
    bookId: BOOK_ID,
    foundationVersion: 1,
    state,
  });
  return {
    schemaVersion: CODEX_MIGRATION_META_SCHEMA_VERSION,
    status: "complete",
    sourceFingerprint: fp,
    archiveRef: `.swarm/archive/codex-migration/${fp}.json`,
    blockers: [],
    report: {},
    legacyStoryFrameAdapter: true,
  };
}

describe("fingerprint / archive forensic", () => {
  it("two different malformed JSON-safe corpora differ in fingerprint and rawState", () => {
    const badA = { trash: "alpha", n: 1 } as unknown as RuntimeState;
    const badB = { trash: "beta", n: 2, extra: true } as unknown as RuntimeState;
    const fa = fingerprintLegacyCodexRawState({
      bookId: BOOK_ID,
      foundationVersion: 1,
      rawState: badA,
    });
    const fb = fingerprintLegacyCodexRawState({
      bookId: BOOK_ID,
      foundationVersion: 1,
      rawState: badB,
    });
    expect(fa).not.toBe(fb);

    const ra = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state: badA,
      entries: [],
      now: NOW,
    });
    const rb = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state: badB,
      entries: [],
      now: NOW,
    });
    expect(ra.outcome).toBe("needs_input");
    expect(rb.outcome).toBe("needs_input");
    expect(ra.sourceFingerprint).toBe(fa);
    expect(rb.sourceFingerprint).toBe(fb);
    expect(ra.archive.kind).toBe("forensic_raw");
    expect(rb.archive.kind).toBe("forensic_raw");
    if (ra.archive.kind === "forensic_raw" && rb.archive.kind === "forensic_raw") {
      expect(ra.archive.rawState).toEqual(badA);
      expect(rb.archive.rawState).toEqual(badB);
      expect(ra.archive.rawState).not.toEqual(rb.archive.rawState);
    }
  });

  it("typed path archive is lossless", () => {
    const state = v1State();
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state,
      entries: [],
      now: NOW,
    });
    expect(result.archive.kind).toBe("typed");
    if (result.archive.kind === "typed") {
      expect(result.archive.bookBible).toEqual(state.bookBible);
      expect(result.archive.characters).toEqual(state.characters);
    }
  });
});

describe("encodeJsonSafeForensic / non-JSON forensic boundary", () => {
  it("accepts plain JSON values", () => {
    const r = encodeJsonSafeForensic({ a: 1, b: [null, "x", true] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(JSON.parse(r.json)).toEqual({ a: 1, b: [null, "x", true] });
    }
  });

  it.each([
    ["cycle", () => {
      const o: Record<string, unknown> = { a: 1 };
      o.self = o;
      return o;
    }],
    ["bigint", () => ({ n: 1n })],
    ["function", () => ({ f: () => 1 })],
    ["symbol", () => ({ s: Symbol("x") })],
    ["undefined property", () => ({ a: 1, b: undefined })],
    ["Map", () => ({ m: new Map([["k", "v"]]) })],
    ["Set", () => ({ s: new Set([1]) })],
    ["Date", () => ({ d: new Date("2026-01-01T00:00:00.000Z") })],
    ["NaN", () => ({ n: Number.NaN })],
  ] as const)("rejects %s without throwing", (_label, factory) => {
    expect(() => encodeJsonSafeForensic(factory())).not.toThrow();
    const r = encodeJsonSafeForensic(factory());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason.length).toBeGreaterThan(0);
  });

  it("schema-invalid non-JSON state → needs_input + non_json_state, no throw", () => {
    const cyclic: Record<string, unknown> = { bad: true };
    cyclic.self = cyclic;
    let result: ReturnType<typeof planLegacyCodexMigration>;
    expect(() => {
      result = planLegacyCodexMigration({
        bookId: BOOK_ID,
        foundationVersion: 1,
        state: cyclic as unknown as RuntimeState,
        entries: [],
        now: NOW,
      });
    }).not.toThrow();
    expect(result!.outcome).toBe("needs_input");
    expect(result!.blockers.some((b) => b.code === "schema")).toBe(true);
    expect(result!.blockers.some((b) => b.code === "non_json_state")).toBe(true);
    expect(result!.archive.kind).toBe("forensic_raw");
    if (result!.archive.kind === "forensic_raw") {
      expect(result!.archive.rawState).toEqual({
        __forensicNonJson: true,
        reason: expect.stringContaining("cycle"),
      });
    }
  });

  it("two non-JSON reasons produce distinct stable fingerprints", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const withBigInt = { n: 1n } as unknown as RuntimeState;
    const a = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state: cyclic as unknown as RuntimeState,
      entries: [],
      now: NOW,
    });
    const b = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state: withBigInt,
      entries: [],
      now: NOW,
    });
    expect(a.sourceFingerprint).not.toBe(b.sourceFingerprint);
    expect(a.outcome).toBe("needs_input");
    expect(b.outcome).toBe("needs_input");
  });

  it("preserves own key __proto__ without mutating Object.prototype", () => {
    const polluted = JSON.parse('{"__proto__":{"polluted":true},"ok":1}');
    // JSON.parse may already poison some engines; build via defineProperty for certainty.
    const raw = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(raw, "__proto__", {
      value: { polluted: true },
      enumerable: true,
      writable: true,
      configurable: true,
    });
    raw.ok = 1;

    const before = ({} as { polluted?: boolean }).polluted;
    const r = encodeJsonSafeForensic(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("unreachable");
    // Encoded object keeps the key as data, not as prototype mutation.
    expect(Object.prototype.hasOwnProperty.call(r.value, "__proto__") ||
      Object.getOwnPropertyDescriptor(r.value as object, "__proto__")).toBeTruthy();
    const desc = Object.getOwnPropertyDescriptor(r.value as object, "__proto__");
    expect(desc?.value).toEqual({ polluted: true });
    expect(({} as { polluted?: boolean }).polluted).toBe(before);
    // Round-trip JSON text retains the key name.
    expect(r.json).toContain('"__proto__"');
    expect(JSON.parse(r.json)).toMatchObject({ ok: 1 });
  });

  it("rejects own symbol keys as non_json (Object.keys would miss them)", () => {
    const o: Record<string | symbol, unknown> = { a: 1 };
    o[Symbol("hidden")] = "secret";
    const r = encodeJsonSafeForensic(o);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/symbol key/i);
  });

  it("shared non-cyclic object identity is rejected (JSON has no identity)", () => {
    const shared = { x: 1 };
    const dag = { left: shared, right: shared };
    const r = encodeJsonSafeForensic(dag);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/shared object identity/i);
  });

  it("true cycle is rejected with cycle reason", () => {
    const o: Record<string, unknown> = {};
    o.self = o;
    const r = encodeJsonSafeForensic(o);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/cycle/i);
  });

  it("-0 normalizes to +0 for stable JSON landing", () => {
    const r = encodeJsonSafeForensic({ n: -0 });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("unreachable");
    const encoded = r.value as { n: number };
    expect(Object.is(encoded.n, -0)).toBe(false);
    expect(encoded.n).toBe(0);
    expect(JSON.parse(r.json)).toEqual({ n: 0 });
  });

  it("rejects sparse Array(1) (must not encode as [null])", () => {
    const sparse = Array(1);
    expect(Object.prototype.hasOwnProperty.call(sparse, 0)).toBe(false);
    const r = encodeJsonSafeForensic(sparse);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/sparse array hole/i);
    // Contrast: dense [null] is valid JSON.
    const denseNull = encodeJsonSafeForensic([null]);
    expect(denseNull.ok).toBe(true);
    if (denseNull.ok) expect(JSON.parse(denseNull.json)).toEqual([null]);
  });

  it("rejects array holes mid-sequence", () => {
    // eslint-disable-next-line no-sparse-arrays
    const holey = [1, , 3];
    const r = encodeJsonSafeForensic(holey);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/sparse array hole/i);
  });

  it("rejects array non-index own string properties", () => {
    const a = [1, 2] as unknown as Record<string, unknown> & unknown[];
    a.foo = "bar";
    const r = encodeJsonSafeForensic(a);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/non-index own property/i);
  });

  it("rejects array own symbol properties", () => {
    const a = [1] as unknown as Record<symbol, unknown> & unknown[];
    a[Symbol("x")] = "hidden";
    const r = encodeJsonSafeForensic(a);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/symbol key/i);
  });

  it("rejects explicit undefined at dense array index", () => {
    const a = [1, undefined, 3];
    const r = encodeJsonSafeForensic(a);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/undefined at \$\[1\]/);
  });

  it("planner: sparse raw state → non_json_state needs_input", () => {
    const sparse = { items: Array(2) } as unknown as RuntimeState;
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state: sparse,
      entries: [],
      now: NOW,
    });
    expect(result.outcome).toBe("needs_input");
    expect(result.blockers.some((b) => b.code === "non_json_state")).toBe(true);
    expect(result.blockers.some((b) => /sparse|hole/i.test(b.message))).toBe(
      true,
    );
  });

  it("rejects non-enumerable own string props (would collide as {})", () => {
    const a: Record<string, unknown> = {};
    Object.defineProperty(a, "hidden", {
      value: "secret-a",
      enumerable: false,
      writable: true,
      configurable: true,
    });
    const b: Record<string, unknown> = {};
    Object.defineProperty(b, "hidden", {
      value: "secret-b",
      enumerable: false,
      writable: true,
      configurable: true,
    });
    // Object.keys sees nothing — must not both encode as {}.
    expect(Object.keys(a)).toEqual([]);
    expect(Object.keys(b)).toEqual([]);
    const ra = encodeJsonSafeForensic(a);
    const rb = encodeJsonSafeForensic(b);
    expect(ra.ok).toBe(false);
    expect(rb.ok).toBe(false);
    if (!ra.ok) expect(ra.reason).toMatch(/non-enumerable own property/i);
    if (!rb.ok) expect(rb.reason).toMatch(/non-enumerable own property/i);
  });

  it("rejects accessor own properties on plain objects", () => {
    const o: Record<string, unknown> = { a: 1 };
    Object.defineProperty(o, "dyn", {
      get: () => 42,
      enumerable: true,
      configurable: true,
    });
    const r = encodeJsonSafeForensic(o);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/accessor own property/i);
  });

  it("planner: non-enumerable raw field → non_json_state, not empty forensic", () => {
    const raw: Record<string, unknown> = { visible: "x" };
    Object.defineProperty(raw, "hidden", {
      value: "must-not-drop",
      enumerable: false,
      writable: true,
      configurable: true,
    });
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state: raw as unknown as RuntimeState,
      entries: [],
      now: NOW,
    });
    expect(result.outcome).toBe("needs_input");
    expect(result.blockers.some((b) => b.code === "non_json_state")).toBe(true);
    expect(result.archive.kind).toBe("forensic_raw");
    if (result.archive.kind === "forensic_raw") {
      expect(result.archive.rawState).toEqual({
        __forensicNonJson: true,
        reason: expect.stringMatching(/non-enumerable/i),
      });
    }
  });
});

describe("name normalize NFKC", () => {
  it("matches project normalizeCodexEntityName", () => {
    expect(normalizeCodexCanonicalName("  Shen　  Yan  ")).toBe(
      normalizeCodexEntityName("  Shen　  Yan  "),
    );
    expect(normalizeCodexCanonicalName("ＡＢＣ")).toBe("abc");
  });
});

describe("global secret winners / orphan", () => {
  it("A exact-id winner + B same-name orphan keeps B blocker", () => {
    const state = emptyRuntimeState();
    state.secrets = [
      SecretSchema.parse({
        id: "sid",
        text: "同一秘闻正文",
        kind: "other",
        status: "hidden",
        revealChapter: 5,
        createdAt: NOW,
        clues: [],
      }),
    ];
    const winner = entry({
      id: "codex:secret:sid",
      kind: "secret",
      name: "同一秘闻正文",
      source: "extracted",
      data: {
        text: "同一秘闻正文",
        secretKind: "other",
        status: "hidden",
        // no revealChapter — will be filled from runtime
      },
    });
    const orphanB = entry({
      id: "codex:secret:orphan-b",
      kind: "secret",
      name: "同一秘闻正文",
      source: "extracted",
      data: {
        text: "同一秘闻正文",
        secretKind: "other",
        status: "hidden",
      },
    });
    const winners = buildSecretMigrationWinners(
      [winner, orphanB],
      state.secrets,
    );
    expect(winners.has("codex:secret:sid")).toBe(true);
    expect(winners.has("codex:secret:orphan-b")).toBe(false);

    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 2,
      state,
      entries: [winner, orphanB],
      now: NOW,
    });
    // orphan B still blocks whole seed integrity
    expect(result.outcome).toBe("needs_input");
    expect(result.blockers.some((b) => b.code === "orphan_secret")).toBe(true);
    expect(result.blockers.some((b) => b.detail === "codex:secret:orphan-b")).toBe(
      true,
    );
  });

  it("unique name match winner suppresses only that entry's orphan", () => {
    const state = emptyRuntimeState();
    state.secrets = [
      SecretSchema.parse({
        id: "runtime-sid",
        text: "唯一可解析秘闻",
        kind: "other",
        status: "hidden",
        revealChapter: 5,
        createdAt: NOW,
        clues: [],
      }),
    ];
    const matched = entry({
      id: "codex:secret:old-name",
      kind: "secret",
      name: "唯一可解析秘闻",
      source: "extracted",
      data: {
        text: "唯一可解析秘闻",
        secretKind: "other",
        status: "hidden",
      },
    });
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 2,
      state,
      entries: [matched],
      now: NOW,
    });
    expect(result.outcome).toBe("ready");
    const u = result.intents.find(
      (i) => i.action === "update" && i.id === matched.id,
    );
    expect(u).toBeDefined();
    expect(u!.action).toBe("update");
    if (u!.action === "update") {
      const fields = u!.patch.ops.map((o) => ("field" in o ? o.field : ""));
      expect(fields).toContain("data.revealChapter");
    }
  });
});

describe("planLegacyCodexMigration", () => {
  it("V1 ready: meta complete + genre_contract on world_rule create", () => {
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state: v1State(),
      entries: [],
      now: NOW,
    });
    expect(result.outcome).toBe("ready");
    expect(result.meta.status).toBe("complete");
    const wr = result.intents.find(
      (i) =>
        i.action === "create"
        && String(i.entry.id) === "codex:world_rule:book-rules",
    );
    expect(wr).toBeDefined();
    expect(wr!.action).toBe("create");
    if (wr!.action === "create" && wr!.entry.kind === "world_rule") {
      expect(wr!.entry.data.ruleType).toBe("genre_contract");
    }
  });

  it("nonempty manual aliases/tags are not appended", () => {
    const state = emptyRuntimeState();
    state.characters = [
      CharacterSchema.parse({
        id: "lin",
        name: "林",
        role: "ally",
        aliases: ["新别名"],
        tags: ["新标签"],
      }),
    ];
    const manual = entry({
      id: "codex:character:lin",
      kind: "character",
      name: "林",
      source: "manual",
      aliases: ["旧别名"],
      tags: ["旧标签"],
      data: {
        role: "ally",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 2,
      state,
      entries: [manual],
      now: NOW,
    });
    const u = result.intents.find(
      (i) => i.action === "update" && i.id === manual.id,
    );
    if (u) {
      expect(u.action).toBe("update");
      if (u.action === "update") {
        const fields = u.patch.ops.map((o) => ("field" in o ? o.field : ""));
        expect(fields).not.toContain("aliases");
        expect(fields).not.toContain("tags");
      }
    }
  });

  it("empty aliases/tags get set from desired", () => {
    const state = emptyRuntimeState();
    state.characters = [
      CharacterSchema.parse({
        id: "lin",
        name: "林",
        role: "ally",
        aliases: ["小林"],
        tags: ["outer"],
      }),
    ];
    const existing = entry({
      id: "codex:character:lin",
      kind: "character",
      name: "林",
      source: "extracted",
      aliases: [],
      tags: [],
      data: {
        role: "ally",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 2,
      state,
      entries: [existing],
      now: NOW,
    });
    const u = result.intents.find(
      (i) => i.action === "update" && i.id === existing.id,
    );
    expect(u).toBeDefined();
    expect(u!.action).toBe("update");
    if (u!.action === "update") {
      const fields = u!.patch.ops.map((o) => ("field" in o ? o.field : ""));
      expect(fields).toEqual(expect.arrayContaining(["aliases", "tags"]));
    }
  });

  it("hook/secret fill-empty produces unconditional update intents", () => {
    const state = emptyRuntimeState();
    state.hooks = [
      HookSchema.parse({
        id: "h1",
        description: "大钩子描述足够长",
        type: "mystery",
        status: "planted",
        startChapter: 1,
        lastAdvancedChapter: 1,
        expectedPayoff: "终章揭晓",
        payoffTiming: "slow-burn",
        coreHook: true,
        promoted: true,
        dependsOn: ["h0"],
      }),
    ];
    state.secrets = [
      SecretSchema.parse({
        id: "s1",
        text: "秘闻全文",
        kind: "other",
        status: "hidden",
        revealChapter: 9,
        createdAt: NOW,
        clues: [{ id: "c1", text: "线索A", plantedChapter: 1 }],
      }),
    ];
    const existingHook = entry({
      id: "codex:hook:h1",
      kind: "hook",
      name: "大钩子描述足够长",
      source: "extracted",
      data: {
        description: "大钩子描述足够长",
        type: "mystery",
        startChapter: 1,
      },
    });
    const existingSecret = entry({
      id: "codex:secret:s1",
      kind: "secret",
      name: "秘闻全文",
      source: "extracted",
      data: {
        text: "秘闻全文",
        secretKind: "other",
        status: "hidden",
        clues: [],
      },
    });
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 2,
      state,
      entries: [existingHook, existingSecret],
      now: NOW,
    });
    const hookU = result.intents.find(
      (i) => i.action === "update" && i.id === "codex:hook:h1",
    );
    expect(hookU).toBeDefined();
    expect(hookU!.action).toBe("update");
    if (hookU!.action !== "update") throw new Error("unreachable");
    const hookFields = hookU!.patch.ops.map((o) =>
      "field" in o ? o.field : "",
    );
    expect(hookFields).toEqual(
      expect.arrayContaining([
        "data.expectedPayoff",
        "data.payoffTiming",
        "data.promoted",
        "data.coreHook",
        "data.dependsOn",
      ]),
    );

    const secretU = result.intents.find(
      (i) => i.action === "update" && i.id === "codex:secret:s1",
    );
    expect(secretU).toBeDefined();
    expect(secretU!.action).toBe("update");
    if (secretU!.action !== "update") throw new Error("unreachable");
    const secretFields = secretU!.patch.ops.map((o) =>
      "field" in o ? o.field : "",
    );
    expect(secretFields).toContain("data.clues");
    expect(secretFields).toContain("data.revealChapter");
  });

  it("complete meta + malformed V1 → needs_input (not already_complete)", () => {
    const state = v1State();
    state.bookBible.roles = "not a role block\n---ROLE---\nname: x\n";
    // fingerprint uses current (malformed roles still valid RuntimeState schema)
    const meta = completeMetaFor(state);
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state,
      entries: [],
      currentMeta: meta,
      now: NOW,
    });
    expect(result.outcome).toBe("needs_input");
    expect(result.intents).toEqual([]);
    expect(result.blockers.length).toBeGreaterThan(0);
  });

  it("complete meta + alias ambiguity → needs_input (not already_complete)", () => {
    const state = v1State();
    state.bookBible.roles = "";
    state.characters = [
      CharacterSchema.parse({ id: "x", name: "沈砚", role: "protagonist" }),
    ];
    const a = entry({
      id: "codex:character:a",
      kind: "character",
      name: "甲",
      aliases: ["沈砚"],
      data: {
        role: "ally",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const b = entry({
      id: "codex:character:b",
      kind: "character",
      name: "乙",
      aliases: ["沈砚"],
      data: {
        role: "ally",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const meta = completeMetaFor(state);
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state,
      entries: [a, b],
      currentMeta: meta,
      now: NOW,
    });
    expect(result.outcome).toBe("needs_input");
    expect(result.blockers.some((b) => b.code === "alias_ambiguity")).toBe(
      true,
    );
    expect(result.intents).toEqual([]);
  });

  it("complete meta + clean full plan → already_complete", () => {
    const state = v1State();
    const meta = completeMetaFor(state);
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state,
      entries: [],
      currentMeta: meta,
      now: NOW,
    });
    expect(result.outcome).toBe("already_complete");
    expect(result.intents).toEqual([]);
  });

  it("dual-source single update", () => {
    const state = v1State();
    state.characters = [
      CharacterSchema.parse({
        id: stableSlug("沈砚"),
        name: "沈砚",
        role: "protagonist",
        currentLocation: "杂役院",
        contrastDetail: "runtime-contrast",
      }),
    ];
    const existing = entry({
      id: `codex:character:${stableSlug("沈砚")}`,
      kind: "character",
      name: "沈砚",
      source: "extracted",
      version: 3,
      data: {
        role: "protagonist",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 1,
      state,
      entries: [existing],
      now: NOW,
    });
    const updates = result.intents.filter(
      (i) => i.action === "update" && i.id === existing.id,
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]!.action).toBe("update");
    if (updates[0]!.action === "update") {
      expect(updates[0]!.expectedVersion).toBe(3);
    }
  });

  it("V2 never parses V1 prose characters", () => {
    const state = v1State();
    state.characters = [];
    state.hooks = [];
    state.secrets = [];
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 2,
      state,
      entries: [],
      now: NOW,
    });
    expect(
      result.intents.filter(
        (i) => i.action === "create" && i.entry.kind === "character",
      ),
    ).toHaveLength(0);
  });

  it("duplicate current ids → needs_input", () => {
    const state = emptyRuntimeState();
    const a = entry({
      id: "codex:character:dup",
      kind: "character",
      name: "甲",
      data: {
        role: "minor",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const b = entry({
      id: "codex:character:dup",
      kind: "character",
      name: "乙",
      data: {
        role: "minor",
        knownInfo: [],
        unknownInfo: [],
        behavioralConstraints: [],
      },
    });
    const result = planLegacyCodexMigration({
      bookId: BOOK_ID,
      foundationVersion: 2,
      state,
      entries: [a, b],
      now: NOW,
    });
    expect(result.outcome).toBe("needs_input");
    expect(result.blockers.some((b) => b.code === "duplicate_id")).toBe(true);
  });
});

describe("stableJsonStringify", () => {
  it("is key-order independent", () => {
    expect(stableJsonStringify({ b: 1, a: 2 })).toBe(
      stableJsonStringify({ a: 2, b: 1 }),
    );
  });
});
