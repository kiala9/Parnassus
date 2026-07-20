import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexStore } from "./fs-codex-store.js";
import {
  __setCodexMigrationMetaUuidFactoryForTests,
  CODEX_MIGRATION_META_BASENAME,
  CODEX_MIGRATION_META_RELATIVE_PATH,
  CODEX_MIGRATION_META_SCHEMA_VERSION,
  CodexMigrationMetaError,
  CodexMigrationMetaSchema,
  CodexMigrationMetaStore,
  isCodexMigrationMetaBasename,
  type CodexMigrationMeta,
} from "./codex-migration-meta.js";

describe("CodexMigrationMetaStore", () => {
  let bookRoot: string;

  beforeEach(() => {
    bookRoot = mkdtempSync(join(tmpdir(), "muses-codex-mig-meta-"));
    __setCodexMigrationMetaUuidFactoryForTests(null);
  });

  afterEach(() => {
    __setCodexMigrationMetaUuidFactoryForTests(null);
    rmSync(bookRoot, { recursive: true, force: true });
  });

  const validMeta = (
    overrides: Partial<CodexMigrationMeta> = {},
  ): CodexMigrationMeta =>
    CodexMigrationMetaSchema.parse({
      schemaVersion: CODEX_MIGRATION_META_SCHEMA_VERSION,
      status: "pending",
      sourceFingerprint: "fp-abc123",
      archiveRef: null,
      blockers: [],
      report: {},
      ...overrides,
    });

  const metaAbs = (): string =>
    join(bookRoot, ".swarm", "codex", CODEX_MIGRATION_META_BASENAME);

  const codexDir = (): string => join(bookRoot, ".swarm", "codex");

  it("exports fixed path constants", () => {
    expect(CODEX_MIGRATION_META_BASENAME).toBe("meta.json");
    expect(CODEX_MIGRATION_META_RELATIVE_PATH).toBe(".swarm/codex/meta.json");
    expect(CODEX_MIGRATION_META_SCHEMA_VERSION).toBe(1);
  });

  it("isCodexMigrationMetaBasename is ASCII case-insensitive", () => {
    expect(isCodexMigrationMetaBasename("meta.json")).toBe(true);
    expect(isCodexMigrationMetaBasename("META.JSON")).toBe(true);
    expect(isCodexMigrationMetaBasename("Meta.Json")).toBe(true);
    expect(isCodexMigrationMetaBasename("meta.JSON")).toBe(true);
    expect(isCodexMigrationMetaBasename("other.json")).toBe(false);
    expect(isCodexMigrationMetaBasename("meta.json.bak")).toBe(false);
    expect(isCodexMigrationMetaBasename(".meta.json")).toBe(false);
  });

  it("load returns null when meta is absent (ENOENT)", () => {
    const store = new CodexMigrationMetaStore({ bookRoot });
    expect(store.load()).toBeNull();
    expect(existsSync(metaAbs())).toBe(false);
  });

  it("save roundtrips with defaults; legacyStoryFrameAdapter defaults false", () => {
    const store = new CodexMigrationMetaStore({ bookRoot });
    const input = {
      schemaVersion: 1 as const,
      status: "pending" as const,
      sourceFingerprint: "fp-1",
      archiveRef: null,
      blockers: [],
      report: {},
      // omit legacyStoryFrameAdapter — schema default
    };
    const saved = store.save(input);
    expect(saved.legacyStoryFrameAdapter).toBe(false);
    expect(saved.status).toBe("pending");
    expect(existsSync(metaAbs())).toBe(true);

    const loaded = store.load();
    expect(loaded).toEqual(saved);
    expect(loaded).not.toBe(saved);

    const onDisk = readFileSync(metaAbs(), "utf8");
    expect(onDisk.endsWith("\n")).toBe(true);
    expect(onDisk).toBe(`${JSON.stringify(saved, null, 2)}\n`);
  });

  it("save accepts all statuses and preserves blockers/report/archiveRef", () => {
    const store = new CodexMigrationMetaStore({ bookRoot });
    for (const status of ["pending", "needs_input", "complete"] as const) {
      const saved = store.save(
        validMeta({
          status,
          archiveRef: "archive://rewound/x",
          blockers: [{ code: "needs_user", message: "pick dual-case" }],
          report: { summary: "mid", updatedAt: "2026-07-20T00:00:00.000Z" },
          legacyStoryFrameAdapter: true,
        }),
      );
      expect(store.load()?.status).toBe(status);
      expect(saved.legacyStoryFrameAdapter).toBe(true);
      expect(saved.blockers).toEqual([
        { code: "needs_user", message: "pick dual-case" },
      ]);
    }
  });

  it("load fails loud on corrupt JSON (does not return null)", () => {
    mkdirSync(codexDir(), { recursive: true });
    writeFileSync(metaAbs(), "{not-json", "utf8");
    const store = new CodexMigrationMetaStore({ bookRoot });
    expect(() => store.load()).toThrow(CodexMigrationMetaError);
    expect(() => store.load()).toThrow(/not valid JSON|invalid_json/i);
  });

  it("load fails loud on unknown status enum and wrong schemaVersion", () => {
    mkdirSync(codexDir(), { recursive: true });
    writeFileSync(
      metaAbs(),
      JSON.stringify({
        schemaVersion: 1,
        status: "running", // unknown
        sourceFingerprint: "fp",
        archiveRef: null,
        blockers: [],
        report: {},
      }),
      "utf8",
    );
    const store = new CodexMigrationMetaStore({ bookRoot });
    expect(() => store.load()).toThrow(CodexMigrationMetaError);
    expect(() => store.load()).toThrow(/schema validation|schema_invalid/i);

    writeFileSync(
      metaAbs(),
      JSON.stringify({
        schemaVersion: 99,
        status: "pending",
        sourceFingerprint: "fp",
        archiveRef: null,
        blockers: [],
        report: {},
      }),
      "utf8",
    );
    expect(() => store.load()).toThrow(/schema validation|schema_invalid/i);
  });

  it("load fails loud on extra unknown keys (strict)", () => {
    mkdirSync(codexDir(), { recursive: true });
    writeFileSync(
      metaAbs(),
      JSON.stringify({
        ...validMeta(),
        readSourceToggle: true,
      }),
      "utf8",
    );
    const store = new CodexMigrationMetaStore({ bookRoot });
    expect(() => store.load()).toThrow(CodexMigrationMetaError);
  });

  it("atomic overwrite: second save replaces content; own temps do not linger", () => {
    const store = new CodexMigrationMetaStore({ bookRoot });
    store.save(validMeta({ sourceFingerprint: "first" }));
    store.save(
      validMeta({
        sourceFingerprint: "second",
        status: "complete",
      }),
    );
    const loaded = store.load();
    expect(loaded?.sourceFingerprint).toBe("second");
    expect(loaded?.status).toBe("complete");

    // Successful save leaves only the durable meta basename (no our UUID temps).
    const names = readdirSync(codexDir());
    expect(names).toContain(CODEX_MIGRATION_META_BASENAME);
    expect(names.filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("save succeeds with pre-existing stale sibling tmp (does not delete or fail on it)", () => {
    mkdirSync(codexDir(), { recursive: true });
    const staleName = "meta.json.old.tmp";
    const stalePath = join(codexDir(), staleName);
    writeFileSync(stalePath, "stale-foreign-tmp\n", "utf8");

    const store = new CodexMigrationMetaStore({ bookRoot });
    const saved = store.save(
      validMeta({ sourceFingerprint: "after-stale", status: "complete" }),
    );
    expect(saved.sourceFingerprint).toBe("after-stale");
    expect(store.load()?.sourceFingerprint).toBe("after-stale");
    // Foreign/stale temp must remain untouched.
    expect(existsSync(stalePath)).toBe(true);
    expect(readFileSync(stalePath, "utf8")).toBe("stale-foreign-tmp\n");
    expect(readdirSync(codexDir())).toEqual(
      expect.arrayContaining([CODEX_MIGRATION_META_BASENAME, staleName]),
    );
  });

  it("EEXIST on exclusive open: does not unlink foreign temp; final meta absent", () => {
    mkdirSync(codexDir(), { recursive: true });
    const fixedId = "11111111-2222-4333-8444-555555555555";
    __setCodexMigrationMetaUuidFactoryForTests(() => fixedId);
    const foreignTmp = join(codexDir(), `meta.json.${fixedId}.tmp`);
    const foreignBytes = "FOREIGN-OWNED-TEMP-BYTES\n";
    writeFileSync(foreignTmp, foreignBytes, "utf8");

    const store = new CodexMigrationMetaStore({ bookRoot });
    expect(() =>
      store.save(validMeta({ sourceFingerprint: "collide" })),
    ).toThrow(CodexMigrationMetaError);
    expect(() =>
      store.save(validMeta({ sourceFingerprint: "collide" })),
    ).toThrow(/write_failed|atomic write failed/i);

    // Foreign temp untouched — must not have been unlinked or rewritten.
    expect(existsSync(foreignTmp)).toBe(true);
    expect(readFileSync(foreignTmp, "utf8")).toBe(foreignBytes);
    expect(existsSync(metaAbs())).toBe(false);
  });

  it("owned temp is cleaned when rename fails after exclusive create", () => {
    mkdirSync(codexDir(), { recursive: true });
    const fixedId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    __setCodexMigrationMetaUuidFactoryForTests(() => fixedId);
    // Final path is a directory → rename(tmp → meta.json) fails after we own tmp.
    mkdirSync(metaAbs(), { recursive: true });

    const ownTmp = join(codexDir(), `meta.json.${fixedId}.tmp`);
    const store = new CodexMigrationMetaStore({ bookRoot });
    expect(() =>
      store.save(validMeta({ sourceFingerprint: "rename-fail" })),
    ).toThrow(/write_failed|atomic write failed/i);

    expect(existsSync(ownTmp)).toBe(false);
    // Directory "meta.json" still there (not a durable meta file).
    expect(existsSync(metaAbs())).toBe(true);
  });

  it("save does not mutate input object; returns independent clones", () => {
    const store = new CodexMigrationMetaStore({ bookRoot });
    const blockers = [{ code: "b1", message: "m1" }];
    const input = {
      schemaVersion: 1 as const,
      status: "needs_input" as const,
      sourceFingerprint: "fp-mut",
      archiveRef: null as string | null,
      blockers,
      report: { summary: "s" },
      legacyStoryFrameAdapter: false,
    };
    const snap = structuredClone(input);
    const saved = store.save(input);
    expect(input).toEqual(snap);
    blockers.push({ code: "injected", message: "nope" });
    expect(saved.blockers).toEqual([{ code: "b1", message: "m1" }]);
    const loaded = store.load();
    expect(loaded?.blockers).toEqual([{ code: "b1", message: "m1" }]);
    loaded!.blockers.push({ code: "x", message: "y" });
    expect(store.load()?.blockers).toEqual([{ code: "b1", message: "m1" }]);
  });

  it("save rejects invalid input before writing", () => {
    const store = new CodexMigrationMetaStore({ bookRoot });
    expect(() =>
      store.save({
        schemaVersion: 1,
        status: "pending",
        archiveRef: null,
        blockers: [],
        report: {},
      }),
    ).toThrow(CodexMigrationMetaError);
    expect(existsSync(metaAbs())).toBe(false);
  });

  it("filePath resolves under bookRoot fixed layout", () => {
    const store = new CodexMigrationMetaStore({ bookRoot });
    expect(store.filePath()).toBe(metaAbs());
    expect(store.filePath().replace(/\\/g, "/")).toMatch(
      /\/\.swarm\/codex\/meta\.json$/,
    );
  });

  it("CodexStore.load/reload skips meta.json — no parse, no quarantine, file stays", () => {
    mkdirSync(codexDir(), { recursive: true });
    const metaBody = JSON.stringify(validMeta({ status: "needs_input" }), null, 2);
    writeFileSync(metaAbs(), `${metaBody}\n`, "utf8");

    // Portable casing-alias fixture: also assert helper treats alternate case
    // as reserved (cannot create two casings on case-insensitive FS).
    expect(isCodexMigrationMetaBasename("META.JSON")).toBe(true);

    const store = CodexStore.load(bookRoot);
    expect(store.list()).toEqual([]);
    expect(existsSync(metaAbs())).toBe(true);
    expect(readFileSync(metaAbs(), "utf8")).toBe(`${metaBody}\n`);
    // No quarantine of meta.
    const corrupt = join(codexDir(), ".corrupt");
    if (existsSync(corrupt)) {
      expect(readdirSync(corrupt).some((n) => /meta/i.test(n))).toBe(false);
    }

    store.reloadFromDisk();
    expect(store.list()).toEqual([]);
    expect(existsSync(metaAbs())).toBe(true);
    expect(readFileSync(metaAbs(), "utf8")).toBe(`${metaBody}\n`);
  });
});
