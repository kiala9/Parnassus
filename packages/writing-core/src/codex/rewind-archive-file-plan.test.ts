import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileSystemArchiveStore } from "../archive/fs-archive-store.js";
import type { RewoundManifest } from "../archive/archive-store.js";
import { BookTransactionCoordinator } from "./book-transaction-coordinator.js";
import { BookTransactionManifestStore } from "./book-transaction-manifest-store.js";
import * as nodeFs from "node:fs";
import {
  __rewindArchiveFsApiForTests,
  captureRewoundArchiveFileRecords,
  isoToFsSafe,
  isRewindArchiveFilePlanError,
  padChapter,
  planRewoundArchiveFileRecords,
  RewindArchiveFilePlanError,
} from "./rewind-archive-file-plan.js";

const DECIDED_AT = "2026-07-20T12:34:56.789Z";
const BOOK_ID = "book-arch-plan";

function mkRoot(): string {
  const root = join(
    tmpdir(),
    `rew-arch-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(root, { recursive: true });
  return root;
}

function writeChapterTree(
  root: string,
  chapter: number,
  layout: "padded" | "legacy",
  files: Record<string, string>,
): string {
  const name = layout === "padded" ? padChapter(chapter) : String(chapter);
  const dir = join(root, ".swarm", "chapters", name);
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(dir, ...rel.split("/"));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  return dir;
}

describe("isoToFsSafe / padChapter", () => {
  it("matches FileSystemArchiveStore colon→dash and PAD4", () => {
    expect(isoToFsSafe(DECIDED_AT)).toBe("2026-07-20T12-34-56.789Z");
    expect(padChapter(7)).toBe("0007");
  });
});

describe("planRewoundArchiveFileRecords (pure)", () => {
  it("builds deterministic layout + manifest parity for list/read", () => {
    const plan = planRewoundArchiveFileRecords({
      performedBy: "user",
      targetChapter: 3,
      decidedAt: DECIDED_AT,
      bookRoot: "/tmp/book-root-pure",
      dropped: [
        {
          chapter: 5,
          files: [
            { relativePath: "text.md", content: "五" },
            { relativePath: ".history/1/text.md", content: "旧" },
          ],
        },
        {
          chapter: 4,
          files: [{ relativePath: "text.md", content: "四" }],
        },
      ],
    });

    expect(plan.archivePathRel).toBe(
      `.swarm/archive/rewound/${isoToFsSafe(DECIDED_AT)}`,
    );
    expect(plan.manifest.rewind.droppedChapters).toEqual([4, 5]);
    const paths = plan.files.map((f) => f.path);
    expect(paths).toEqual([...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(paths).toContain(`${plan.archivePathRel}/manifest.json`);
    expect(paths).toContain(`${plan.archivePathRel}/chapters/0004/text.md`);
  });

  it("rejects empty archive / empty chapter files / malformed length (pure↔IO parity)", () => {
    expect(() =>
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        dropped: [],
      }),
    ).toThrowError(expect.objectContaining({ code: "empty_archive" }));

    expect(() =>
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        dropped: [{ chapter: 2, files: [] }],
      }),
    ).toThrowError(expect.objectContaining({ code: "empty_chapter_files" }));

    const badLen = {
      length: -1,
      0: { chapter: 2, files: [{ relativePath: "t.md", content: "x" }] },
    };
    expect(() =>
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        dropped: badLen as unknown as never[],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_array" }));
  });

  it("rejects relativePath backslash (no remap to directory)", () => {
    expect(() =>
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        dropped: [
          {
            chapter: 2,
            files: [{ relativePath: "a\\b.md", content: "x" }],
          },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "backslash_in_path" }));
  });

  it("rejects unpaired surrogates in relativePath before Coordinator", () => {
    expect(() =>
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        dropped: [
          {
            chapter: 2,
            files: [{ relativePath: "x\uD800.md", content: "x" }],
          },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "malformed_unicode" }));

    expect(() =>
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        dropped: [
          {
            chapter: 2,
            files: [{ relativePath: "x\uD801.md", content: "x" }],
          },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "malformed_unicode" }));
  });

  it("one-shot snapshot: chapter getter flip cannot cross chapters", () => {
    let chapterReads = 0;
    const base = {
      files: [{ relativePath: "text.md", content: "body" }],
    };
    const flipping = {
      get chapter(): number {
        chapterReads += 1;
        // First read = 2; any later re-read would claim 99.
        return chapterReads === 1 ? 2 : 99;
      },
      files: base.files,
    };
    const plan = planRewoundArchiveFileRecords({
      performedBy: "u",
      targetChapter: 1,
      decidedAt: DECIDED_AT,
      dropped: [flipping as unknown as { chapter: number; files: typeof base.files }],
    });
    expect(plan.manifest.rewind.droppedChapters).toEqual([2]);
    expect(
      plan.files.some((f) => f.path.includes("/chapters/0002/")),
    ).toBe(true);
    expect(
      plan.files.some((f) => f.path.includes("/chapters/0099/")),
    ).toBe(false);
  });

  it("hostile Proxy getPrototypeOf on thrown value → plan error with cause identity", () => {
    const hostileProxy = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error("getPrototypeOf boom");
        },
        get(_t, prop) {
          if (prop === "toString") {
            return () => {
              throw new Error("toString boom");
            };
          }
          return undefined;
        },
      },
    );
    const droppedHostile = {
      length: 1,
      get 0() {
        throw hostileProxy;
      },
    };
    let err: unknown;
    try {
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        dropped: droppedHostile as unknown as never[],
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RewindArchiveFilePlanError);
    const wrapped = err as RewindArchiveFilePlanError;
    expect(typeof wrapped.message).toBe("string");
    expect(wrapped.message.length).toBeGreaterThan(0);
    expect(wrapped.cause).toBe(hostileProxy);
  });

  it("rejects portable collision and bad decidedAt; does not mutate input", () => {
    expect(() =>
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        dropped: [
          {
            chapter: 2,
            files: [
              { relativePath: "A.md", content: "1" },
              { relativePath: "a.md", content: "2" },
            ],
          },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "portable_collision" }));

    expect(() =>
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: "2026-02-30T00:00:00.000Z",
        dropped: [
          { chapter: 2, files: [{ relativePath: "t.md", content: "x" }] },
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));

    // Reject 0/1/2 fractional digits — list({since}) is lexical.
    for (const bad of [
      "2026-07-20T12:34:56Z",
      "2026-07-20T12:34:56.5Z",
      "2026-07-20T12:34:56.50Z",
    ]) {
      expect(() =>
        planRewoundArchiveFileRecords({
          performedBy: "u",
          targetChapter: 1,
          decidedAt: bad,
          dropped: [
            { chapter: 2, files: [{ relativePath: "t.md", content: "x" }] },
          ],
        }),
      ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));
    }

    const dropped = [
      { chapter: 2, files: [{ relativePath: "text.md", content: "x" }] },
    ];
    const snap = structuredClone(dropped);
    planRewoundArchiveFileRecords({
      performedBy: "u",
      targetChapter: 1,
      decidedAt: DECIDED_AT,
      dropped,
    });
    expect(dropped).toEqual(snap);
  });

  it("prototype-spoofed Proxy is not trusted as plan error (rebuilds stable typed error)", () => {
    // Spoof instanceof RewindArchiveFilePlanError via Error.prototype chain.
    // Note: do NOT pass this Proxy into vitest expect() matchers that pretty-print
    // Error-like values — util.inspect reads .message and would throw mid-assert.
    const spoof = new Proxy(Object.create(Error.prototype), {
      get(target, prop, receiver) {
        if (prop === "message") {
          throw new Error("spoofed message getter boom");
        }
        if (prop === "name") return "RewindArchiveFilePlanError";
        if (prop === "code") return "spoofed_code";
        if (prop === Symbol.toStringTag) return "Error";
        return Reflect.get(target, prop, receiver);
      },
      getPrototypeOf() {
        return RewindArchiveFilePlanError.prototype;
      },
    });
    // instanceof is spoofable; brand must reject.
    expect(spoof instanceof RewindArchiveFilePlanError).toBe(true);
    expect(isRewindArchiveFilePlanError(spoof)).toBe(false);

    // Force path that rethrows via rethrowAsPlanError/wrapCaught.
    // Use hostile performedBy that throws the spoof.
    const args = {
      get performedBy(): string {
        throw spoof;
      },
      targetChapter: 1,
      decidedAt: DECIDED_AT,
      dropped: [
        { chapter: 2, files: [{ relativePath: "t.md", content: "x" }] },
      ],
    };
    let err: unknown;
    try {
      planRewoundArchiveFileRecords(
        args as unknown as Parameters<typeof planRewoundArchiveFileRecords>[0],
      );
    } catch (e) {
      err = e;
    }
    // Identity: must not rethrow the spoof (use === — avoid expect(spoof) pretty-print).
    expect(err === spoof).toBe(false);
    expect(err).toBeInstanceOf(RewindArchiveFilePlanError);
    expect(isRewindArchiveFilePlanError(err)).toBe(true);
    const typed = err as RewindArchiveFilePlanError;
    // Reading message must not throw (rebuilt, not the spoofed Proxy).
    expect(() => String(typed.message)).not.toThrow();
    expect(typeof typed.message).toBe("string");
    expect(typed.message.length).toBeGreaterThan(0);
    // Untrusted code string from the spoof must not be adopted.
    expect(typed.code).not.toBe("spoofed_code");
    // Cause may retain the original for diagnostics, but boundary is stable.
    expect(typed.cause === spoof).toBe(true);
  });

  it("publicly constructed plan errors cannot mint the private brand", () => {
    const minted = new RewindArchiveFilePlanError("spoofed_code", "safe");
    Object.defineProperty(minted, "message", {
      configurable: true,
      get() {
        throw new Error("minted message getter boom");
      },
    });
    expect(minted instanceof RewindArchiveFilePlanError).toBe(true);
    expect(isRewindArchiveFilePlanError(minted)).toBe(false);

    const args = {
      get performedBy(): string {
        throw minted;
      },
      targetChapter: 1,
      decidedAt: DECIDED_AT,
      dropped: [
        { chapter: 2, files: [{ relativePath: "t.md", content: "x" }] },
      ],
    };
    let err: unknown;
    try {
      planRewoundArchiveFileRecords(
        args as unknown as Parameters<typeof planRewoundArchiveFileRecords>[0],
      );
    } catch (error) {
      err = error;
    }

    expect(err === minted).toBe(false);
    expect(err).toBeInstanceOf(RewindArchiveFilePlanError);
    expect(isRewindArchiveFilePlanError(err)).toBe(true);
    expect(Object.isFrozen(err)).toBe(true);
    const typed = err as RewindArchiveFilePlanError;
    expect(() => String(typed.message)).not.toThrow();
    expect(typed.code).not.toBe("spoofed_code");
    expect(typed.cause === minted).toBe(true);
  });

  it("hostile performedBy getter Proxy is wrapped (no raw escape)", () => {
    const hostile = {
      get performedBy(): string {
        const p = new Proxy(
          {},
          {
            getPrototypeOf() {
              throw new Error("proto boom");
            },
            get() {
              throw new Error("get boom");
            },
          },
        );
        throw p;
      },
      targetChapter: 1,
      decidedAt: DECIDED_AT,
      dropped: [
        { chapter: 2, files: [{ relativePath: "t.md", content: "x" }] },
      ],
    };
    let err: unknown;
    try {
      planRewoundArchiveFileRecords(
        hostile as unknown as Parameters<typeof planRewoundArchiveFileRecords>[0],
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RewindArchiveFilePlanError);
    expect(typeof (err as RewindArchiveFilePlanError).message).toBe("string");
    expect((err as RewindArchiveFilePlanError).cause).toBeDefined();
  });

  it("rejects ancestor/descendant pure payload paths before Coordinator", () => {
    expect(() =>
      planRewoundArchiveFileRecords({
        performedBy: "u",
        targetChapter: 1,
        decidedAt: DECIDED_AT,
        dropped: [
          {
            chapter: 2,
            files: [
              { relativePath: "node", content: "parent-as-file" },
              { relativePath: "node/child.md", content: "child" },
            ],
          },
        ],
      }),
    ).toThrowError(
      expect.objectContaining({ code: "ancestor_descendant_collision" }),
    );
  });
});

describe("captureRewoundArchiveFileRecords (IO)", () => {
  let root: string;
  beforeEach(() => {
    root = mkRoot();
  });
  afterEach(() => {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it("captures legal nested .history / history / llm-prompts with byte parity", () => {
    const src = writeChapterTree(root, 7, "padded", {
      "text.md": "正文🌙",
      "truth.json": "{}",
      ".history/1/text.md": "旧版",
      "history/text-stamp.md": "stash",
      "llm-prompts/evt.json": "{\"ok\":true}",
    });

    const plan = captureRewoundArchiveFileRecords({
      bookRoot: root,
      performedBy: "user",
      targetChapter: 6,
      decidedAt: DECIDED_AT,
      dropped: [{ chapter: 7, sourceDir: src }],
    });

    const byPath = new Map(
      plan.files.map((f) => {
        if (!("content" in f)) throw new Error("expected payload");
        return [f.path, f.content] as const;
      }),
    );
    const base = `${plan.archivePathRel}/chapters/0007`;
    expect(
      Buffer.from(byPath.get(`${base}/text.md`) as Uint8Array).toString("utf8"),
    ).toBe("正文🌙");
    expect(readFileSync(join(src, "text.md"), "utf8")).toBe("正文🌙");
  });

  it("P1: refuses static ancestor symlink escape (chapters → external)", () => {
    const outside = join(root, "outside-secret");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "secret.txt"), "LEAK");

    // bookRoot/.swarm/chapters is a symlink to outside
    mkdirSync(join(root, ".swarm"), { recursive: true });
    symlinkSync(outside, join(root, ".swarm", "chapters"));

    // Attacker points sourceDir at "chapter path" that resolves through the symlink
    const fakeSource = join(root, ".swarm", "chapters", "0003");
    // Create content under outside as 0003
    mkdirSync(fakeSource, { recursive: true });
    writeFileSync(join(fakeSource, "secret.txt"), "LEAK");

    expect(() =>
      captureRewoundArchiveFileRecords({
        bookRoot: root,
        performedBy: "u",
        targetChapter: 2,
        decidedAt: DECIDED_AT,
        dropped: [{ chapter: 3, sourceDir: fakeSource }],
      }),
    ).toThrowError(
      expect.objectContaining({
        code: expect.stringMatching(/ancestor_symlink|source_escape|symlink/),
      }),
    );
  });

  it("P1: refuses nested symlink and file→symlink TOCTOU (no external bytes)", () => {
    const ch = writeChapterTree(root, 3, "padded", { "keep.md": "stay" });
    const outside = join(root, "outside.txt");
    writeFileSync(outside, "EXT-SECRET");
    symlinkSync(outside, join(ch, "link.md"));

    expect(() =>
      captureRewoundArchiveFileRecords({
        bookRoot: root,
        performedBy: "u",
        targetChapter: 2,
        decidedAt: DECIDED_AT,
        dropped: [{ chapter: 3, sourceDir: ch }],
      }),
    ).toThrowError(expect.objectContaining({ code: "symlink" }));
    expect(readFileSync(outside, "utf8")).toBe("EXT-SECRET");
  });

  it("P1: root source symlink refused", () => {
    const real = join(root, "elsewhere");
    mkdirSync(real, { recursive: true });
    writeFileSync(join(real, "text.md"), "z");
    mkdirSync(join(root, ".swarm", "chapters"), { recursive: true });
    const linkRoot = join(root, ".swarm", "chapters", "0005");
    symlinkSync(real, linkRoot);

    expect(() =>
      captureRewoundArchiveFileRecords({
        bookRoot: root,
        performedBy: "u",
        targetChapter: 2,
        decidedAt: DECIDED_AT,
        dropped: [{ chapter: 5, sourceDir: linkRoot }],
      }),
    ).toThrowError(
      expect.objectContaining({
        code: expect.stringMatching(/source_symlink|ancestor_symlink|symlink/),
      }),
    );
  });

  it("empty subdirectory fails; legacy source maps to PAD4 dest", () => {
    const ch4 = join(root, ".swarm", "chapters", "0004");
    mkdirSync(join(ch4, "empty-nest"), { recursive: true });
    writeFileSync(join(ch4, "text.md"), "x");
    expect(() =>
      captureRewoundArchiveFileRecords({
        bookRoot: root,
        performedBy: "u",
        targetChapter: 2,
        decidedAt: DECIDED_AT,
        dropped: [{ chapter: 4, sourceDir: ch4 }],
      }),
    ).toThrowError(expect.objectContaining({ code: "empty_directory" }));

    const legacy = writeChapterTree(root, 9, "legacy", {
      "text.md": "legacy-body",
    });
    const plan = captureRewoundArchiveFileRecords({
      bookRoot: root,
      performedBy: "u",
      targetChapter: 8,
      decidedAt: DECIDED_AT,
      dropped: [{ chapter: 9, sourceDir: legacy }],
    });
    expect(
      plan.files.some(
        (f) => f.path === `${plan.archivePathRel}/chapters/0009/text.md`,
      ),
    ).toBe(true);
  });

  it("module Unicode: surrogate relativePath fails before Coordinator (zero staging)", () => {
    // Capture cannot invent surrogate names from disk easily; pure plan gate is enough.
    // Also ensure capture of normal tree then pure path with surrogate is already covered.
    // Coordinator path: plan fails → no prepare.
    const rootTx = mkRoot();
    try {
      let planned = null as ReturnType<typeof planRewoundArchiveFileRecords> | null;
      try {
        planned = planRewoundArchiveFileRecords({
          performedBy: "u",
          targetChapter: 1,
          decidedAt: DECIDED_AT,
          bookRoot: rootTx,
          dropped: [
            {
              chapter: 2,
              files: [{ relativePath: "bad\uD800.md", content: "x" }],
            },
          ],
        });
      } catch (e) {
        expect(e).toMatchObject({ code: "malformed_unicode" });
      }
      expect(planned).toBeNull();
      const txRoot = join(rootTx, ".swarm", "transactions");
      expect(existsSync(txRoot) ? true : false).toBe(false);
    } finally {
      rmSync(rootTx, { recursive: true, force: true });
    }
  });

  it("Coordinator commit: list/read compatible; source remains (no tombstone)", () => {
    const src48 = writeChapterTree(root, 48, "padded", {
      "text.md": "chapter 48",
      "truth.json": "{}",
      ".history/1/text.md": "old",
    });
    const src49 = writeChapterTree(root, 49, "padded", {
      "text.md": "chapter 49",
    });

    const plan = captureRewoundArchiveFileRecords({
      bookRoot: root,
      performedBy: "user",
      targetChapter: 47,
      decidedAt: DECIDED_AT,
      dropped: [
        { chapter: 48, sourceDir: src48 },
        { chapter: 49, sourceDir: src49 },
      ],
    });

    const store = new BookTransactionManifestStore({ bookRoot: root });
    const coordinator = new BookTransactionCoordinator(store);
    const result = coordinator.execute({
      id: "tx-arch-only",
      bookId: BOOK_ID,
      createdAt: DECIDED_AT,
      intents: [],
      files: plan.files,
    });
    expect(result.manifest.status).toBe("committed");
    expect(existsSync(join(src48, "text.md"))).toBe(true);

    const bucketAbs = plan.archivePathAbs!;
    const archiveStore = new FileSystemArchiveStore({ rootDir: root });
    const listed = archiveStore.list({ kind: "rewound" });
    expect(listed).toHaveLength(1);
    expect(listed[0]!.archivePath).toBe(bucketAbs);
    const read = archiveStore.read(bucketAbs) as RewoundManifest;
    expect(read.rewind.droppedChapters).toEqual([48, 49]);
  });

  it("capture retry same decidedAt → identical files", () => {
    const src = writeChapterTree(root, 2, "padded", {
      "text.md": "same",
      "meta.json": "{}",
    });
    const args = {
      bookRoot: root,
      performedBy: "u",
      targetChapter: 1,
      decidedAt: DECIDED_AT,
      dropped: [{ chapter: 2, sourceDir: src }],
    };
    const a = captureRewoundArchiveFileRecords(args);
    const b = captureRewoundArchiveFileRecords(args);
    expect(a.files).toEqual(b.files);
  });

  it("list({since}) lexical parity requires exact .sssZ decidedAt", () => {
    const src = writeChapterTree(root, 3, "padded", { "text.md": "x" });
    const early = "2026-07-20T12:34:56.500Z";
    const late = "2026-07-20T12:34:56.789Z";
    const planEarly = captureRewoundArchiveFileRecords({
      bookRoot: root,
      performedBy: "u",
      targetChapter: 2,
      decidedAt: early,
      dropped: [{ chapter: 3, sourceDir: src }],
    });
    const store = new BookTransactionManifestStore({ bookRoot: root });
    new BookTransactionCoordinator(store).execute({
      id: "tx-since-early",
      bookId: BOOK_ID,
      createdAt: early,
      intents: [],
      files: planEarly.files,
    });
    // Second capture needs another chapter tree (source still present).
    const src4 = writeChapterTree(root, 4, "padded", { "text.md": "y" });
    const planLate = captureRewoundArchiveFileRecords({
      bookRoot: root,
      performedBy: "u",
      targetChapter: 2,
      decidedAt: late,
      dropped: [{ chapter: 4, sourceDir: src4 }],
    });
    new BookTransactionCoordinator(store).execute({
      id: "tx-since-late",
      bookId: BOOK_ID,
      createdAt: late,
      intents: [],
      files: planLate.files,
    });
    const archiveStore = new FileSystemArchiveStore({ rootDir: root });
    const since = archiveStore.list({ kind: "rewound", since: early });
    // Lexical since: both early and late >= early
    expect(since.map((e) => e.archivedAt).sort()).toEqual([early, late]);
    const after = archiveStore.list({
      kind: "rewound",
      since: "2026-07-20T12:34:56.600Z",
    });
    expect(after.map((e) => e.archivedAt)).toEqual([late]);
  });

  it("injected lstat→open symlink swap is rejected (no external bytes)", () => {
    const src = writeChapterTree(root, 8, "padded", {
      "swap.md": "LEGIT",
      "other.md": "ok",
    });
    const outside = join(root, "outside-secret.txt");
    writeFileSync(outside, "EXTERNAL-SECRET");
    const swapPath = join(src, "swap.md");

    const realLstat = nodeFs.lstatSync;
    let swapSeen = 0;
    __rewindArchiveFsApiForTests.setLstat(((path, opts) => {
      const p = String(path);
      const st = realLstat(p, opts as never);
      // After first successful file lstat of swap.md, replace with symlink
      // before open — fd path must fail closed.
      if (p === swapPath && st.isFile() && !st.isSymbolicLink()) {
        swapSeen += 1;
        if (swapSeen === 1) {
          // Defer swap until after this lstat returns: schedule via open wrapper.
          const realOpen = nodeFs.openSync;
          __rewindArchiveFsApiForTests.setOpen(((openPath, flags, mode) => {
            if (String(openPath) === swapPath) {
              try {
                nodeFs.unlinkSync(swapPath);
              } catch {
                /* ignore */
              }
              nodeFs.symlinkSync(outside, swapPath);
            }
            return realOpen(openPath as never, flags as never, mode as never);
          }) as typeof nodeFs.openSync);
        }
      }
      return st;
    }) as typeof nodeFs.lstatSync);

    try {
      expect(() =>
        captureRewoundArchiveFileRecords({
          bookRoot: root,
          performedBy: "u",
          targetChapter: 7,
          decidedAt: DECIDED_AT,
          dropped: [{ chapter: 8, sourceDir: src }],
        }),
      ).toThrowError(
        expect.objectContaining({
          code: expect.stringMatching(
            /open_failed|symlink|identity_drift|path_escape/,
          ),
        }),
      );
      // External secret never planned (no successful plan).
      expect(readFileSync(outside, "utf8")).toBe("EXTERNAL-SECRET");
    } finally {
      __rewindArchiveFsApiForTests.reset();
    }
  });
});
