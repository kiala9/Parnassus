import { describe, expect, it } from "vitest";
import {
  REWIND_TRANSACTION_ID_HEX_LENGTH,
  REWIND_TRANSACTION_ID_PREFIX,
  RewindTransactionIdError,
  buildRewindTransactionId,
} from "./rewind-transaction-id.js";

/** Mirror ManifestStore / Coordinator unsafe txId checks. */
function isManifestSafeTxId(id: string): boolean {
  return (
    typeof id === "string"
    && id.length > 0
    && !id.includes("/")
    && !id.includes("\\")
    && !id.includes("..")
    && !id.includes(":")
    && !id.includes("\0")
  );
}

const BASE = {
  bookId: "book:demo",
  targetChapter: 4,
  decidedAt: "2026-07-20T12:00:00.000Z",
  performedBy: "user",
  droppedChapters: [5, 7, 6] as const,
} as const;

describe("buildRewindTransactionId", () => {
  it("is stable; prefix + lowercase hex regex; Manifest-safe length", () => {
    const a = buildRewindTransactionId({
      ...BASE,
      droppedChapters: [...BASE.droppedChapters],
    });
    const b = buildRewindTransactionId({
      ...BASE,
      droppedChapters: [...BASE.droppedChapters],
    });
    expect(a).toBe(b);
    expect(a.startsWith(REWIND_TRANSACTION_ID_PREFIX)).toBe(true);
    expect(a).toMatch(
      new RegExp(
        `^${REWIND_TRANSACTION_ID_PREFIX}[0-9a-f]{${REWIND_TRANSACTION_ID_HEX_LENGTH}}$`,
      ),
    );
    expect(a).toHaveLength(
      REWIND_TRANSACTION_ID_PREFIX.length + REWIND_TRANSACTION_ID_HEX_LENGTH,
    );
    expect(isManifestSafeTxId(a)).toBe(true);
    expect(a).toBe(
      "rewind-tx-v1-36068fa30857fcbb7e1fcd5b97b9a8e5dd2cf4bcd69980cfe3f5ddac1dfac6d5",
    );
  });

  it("length-prefix prevents delimiter collisions (a|bc vs ab|c)", () => {
    const left = buildRewindTransactionId({
      bookId: "a",
      targetChapter: 1,
      decidedAt: BASE.decidedAt,
      performedBy: "bc",
      droppedChapters: [],
    });
    const right = buildRewindTransactionId({
      bookId: "ab",
      targetChapter: 1,
      decidedAt: BASE.decidedAt,
      performedBy: "c",
      droppedChapters: [],
    });
    expect(left).not.toBe(right);

    const leftBook = buildRewindTransactionId({
      bookId: "a|bc",
      targetChapter: 0,
      decidedAt: BASE.decidedAt,
      performedBy: "x",
      droppedChapters: [],
    });
    const rightBook = buildRewindTransactionId({
      bookId: "a",
      targetChapter: 0,
      decidedAt: BASE.decidedAt,
      performedBy: "|bcx",
      droppedChapters: [],
    });
    expect(leftBook).not.toBe(rightBook);

    // Without the performedBy length prefix, these performer/count/u64 byte
    // sequences would be identical.
    const leftPerformer = buildRewindTransactionId({
      bookId: "b",
      targetChapter: 0,
      decidedAt: BASE.decidedAt,
      performedBy: "p\0\0\0\x01\0\0\0\x01",
      droppedChapters: [],
    });
    const rightPerformer = buildRewindTransactionId({
      bookId: "b",
      targetChapter: 0,
      decidedAt: BASE.decidedAt,
      performedBy: "p",
      droppedChapters: [2 ** 32],
    });
    expect(leftPerformer).not.toBe(rightPerformer);
  });

  it("fail-closed on unpaired surrogates; U+FFFD legal and distinct; emoji legal", () => {
    const d800 = "\uD800";
    const d801 = "\uD801";
    const fffd = "\uFFFD";

    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        bookId: d800,
        droppedChapters: [],
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "malformed_unicode",
        name: "RewindTransactionIdError",
      }),
    );
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        bookId: d801,
        droppedChapters: [],
      }),
    ).toThrowError(expect.objectContaining({ code: "malformed_unicode" }));
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        performedBy: "\uDC00",
        droppedChapters: [],
      }),
    ).toThrowError(expect.objectContaining({ code: "malformed_unicode" }));

    // Lone U+FFFD is a real scalar — allowed (and would collide with D800 if
    // Buffer UTF-8 replacement were used without the surrogate guard).
    const withFffd = buildRewindTransactionId({
      ...BASE,
      bookId: fffd,
      droppedChapters: [],
    });
    expect(isManifestSafeTxId(withFffd)).toBe(true);

    // Valid surrogate pair (emoji) accepted and stable.
    const emoji = buildRewindTransactionId({
      bookId: "书:卷一",
      targetChapter: 3,
      decidedAt: BASE.decidedAt,
      performedBy: "作者-🐉",
      droppedChapters: [4],
    });
    expect(emoji).toBe(
      buildRewindTransactionId({
        bookId: "书:卷一",
        targetChapter: 3,
        decidedAt: BASE.decidedAt,
        performedBy: "作者-🐉",
        droppedChapters: [4],
      }),
    );
    expect(emoji).toMatch(
      new RegExp(
        `^${REWIND_TRANSACTION_ID_PREFIX}[0-9a-f]{${REWIND_TRANSACTION_ID_HEX_LENGTH}}$`,
      ),
    );
  });

  it("accepts 0 / 2^32 / MAX_SAFE targetChapter (u64 BE); rejects unsafe", () => {
    const base = {
      bookId: "b",
      decidedAt: BASE.decidedAt,
      performedBy: "p",
      droppedChapters: [] as number[],
    };
    const t0 = buildRewindTransactionId({ ...base, targetChapter: 0 });
    const t32 = buildRewindTransactionId({ ...base, targetChapter: 2 ** 32 });
    const t32p1 = buildRewindTransactionId({
      ...base,
      targetChapter: 2 ** 32 + 1,
    });
    const tMax = buildRewindTransactionId({
      ...base,
      targetChapter: Number.MAX_SAFE_INTEGER,
    });
    expect(new Set([t0, t32, t32p1, tMax]).size).toBe(4);

    expect(() =>
      buildRewindTransactionId({ ...base, targetChapter: -1 }),
    ).toThrowError(expect.objectContaining({ code: "invalid_chapter" }));
    expect(() =>
      buildRewindTransactionId({ ...base, targetChapter: 1.5 }),
    ).toThrowError(expect.objectContaining({ code: "invalid_chapter" }));
    expect(() =>
      buildRewindTransactionId({ ...base, targetChapter: Number.NaN }),
    ).toThrowError(expect.objectContaining({ code: "invalid_chapter" }));
    expect(() =>
      buildRewindTransactionId({
        ...base,
        targetChapter: Number.MAX_SAFE_INTEGER + 1,
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_chapter" }));
  });

  it("rejects invalid decidedAt (shape / whitespace / calendar overflow / missing .sss)", () => {
    const base = {
      bookId: "b",
      targetChapter: 0,
      performedBy: "p",
      droppedChapters: [] as number[],
    };
    expect(() =>
      buildRewindTransactionId({ ...base, decidedAt: "" }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));
    expect(() =>
      buildRewindTransactionId({ ...base, decidedAt: "not-a-date" }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));
    expect(() =>
      buildRewindTransactionId({
        ...base,
        decidedAt: " 2026-07-20T12:00:00.000Z",
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));
    // Missing fractional seconds — not exact .sssZ.
    expect(() =>
      buildRewindTransactionId({
        ...base,
        decidedAt: "2026-07-20T12:00:00Z",
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));
    // Calendar overflow that Date.parse would normalize.
    expect(() =>
      buildRewindTransactionId({
        ...base,
        decidedAt: "2026-02-30T00:00:00.000Z",
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "invalid_decidedAt",
        message: expect.stringMatching(/calendar|normalizes/i),
      }),
    );
    expect(() =>
      buildRewindTransactionId({
        ...base,
        decidedAt: "2025-02-29T12:00:00.000Z",
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_decidedAt" }));
    // Valid leap-year Feb 29.
    expect(() =>
      buildRewindTransactionId({
        ...base,
        decidedAt: "2024-02-29T12:00:00.000Z",
      }),
    ).not.toThrow();
  });

  it("rejects duplicate / ≤ target dropped chapters; accepts empty", () => {
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        droppedChapters: [5, 5],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_droppedChapters" }));
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        targetChapter: 4,
        droppedChapters: [4],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_droppedChapters" }));
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        targetChapter: 4,
        droppedChapters: [3],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_droppedChapters" }));
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        droppedChapters: [5, -1],
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_droppedChapters" }));

    const empty = buildRewindTransactionId({
      ...BASE,
      droppedChapters: [],
    });
    expect(isManifestSafeTxId(empty)).toBe(true);
  });

  it("same logical dropped set is order-insensitive (permutation stability)", () => {
    const a = buildRewindTransactionId({
      ...BASE,
      droppedChapters: [5, 7, 6],
    });
    const b = buildRewindTransactionId({
      ...BASE,
      droppedChapters: [7, 5, 6],
    });
    const c = buildRewindTransactionId({
      ...BASE,
      droppedChapters: [6, 7, 5],
    });
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it("fails closed on droppedChapters Proxies and throwing element accessors", () => {
    let proxyReads = 0;
    const proxied = new Proxy([5], {
      get(target, property, receiver) {
        proxyReads += 1;
        if (property === "length") return Number.NaN;
        return Reflect.get(target, property, receiver);
      },
    });
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        droppedChapters: proxied,
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "invalid_droppedChapters",
        name: "RewindTransactionIdError",
      }),
    );
    expect(proxyReads).toBe(0);

    const accessorBacked = [5];
    Object.defineProperty(accessorBacked, 0, {
      configurable: true,
      get() {
        throw new Error("element boom");
      },
    });
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        droppedChapters: accessorBacked,
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "invalid_droppedChapters",
        message: expect.stringContaining("could not be read"),
      }),
    );

    let laterReads = 0;
    const sparse = new Array<number>(0xffff_ffff);
    Object.defineProperty(sparse, 1, {
      configurable: true,
      get() {
        laterReads += 1;
        throw new Error("must not reach later element");
      },
    });
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        droppedChapters: sparse,
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "invalid_droppedChapters",
        message: expect.stringContaining("droppedChapters[0]"),
      }),
    );
    expect(laterReads).toBe(0);
  });

  it("changes when any bound field changes", () => {
    const id = buildRewindTransactionId({
      ...BASE,
      droppedChapters: [...BASE.droppedChapters],
    });
    expect(
      buildRewindTransactionId({
        ...BASE,
        bookId: "book:2",
        droppedChapters: [...BASE.droppedChapters],
      }),
    ).not.toBe(id);
    expect(
      buildRewindTransactionId({
        ...BASE,
        targetChapter: 3,
        droppedChapters: [...BASE.droppedChapters],
      }),
    ).not.toBe(id);
    expect(
      buildRewindTransactionId({
        ...BASE,
        decidedAt: "2026-07-20T12:00:00.001Z",
        droppedChapters: [...BASE.droppedChapters],
      }),
    ).not.toBe(id);
    expect(
      buildRewindTransactionId({
        ...BASE,
        performedBy: "other",
        droppedChapters: [...BASE.droppedChapters],
      }),
    ).not.toBe(id);
    expect(
      buildRewindTransactionId({
        ...BASE,
        droppedChapters: [5, 6],
      }),
    ).not.toBe(id);
    expect(
      buildRewindTransactionId({
        ...BASE,
        droppedChapters: [5, 6, 8],
      }),
    ).not.toBe(id);
  });

  it("rejects empty / non-string bookId and performedBy", () => {
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        bookId: "",
        droppedChapters: [],
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "invalid_field",
        name: "RewindTransactionIdError",
      }),
    );
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        performedBy: "",
        droppedChapters: [],
      }),
    ).toThrow(RewindTransactionIdError);
    expect(() =>
      buildRewindTransactionId({
        ...BASE,
        bookId: 1 as unknown as string,
        droppedChapters: [],
      }),
    ).toThrow(/bookId/);
  });

  it("output never contains ManifestStore-forbidden characters", () => {
    const samples = [
      {
        bookId: "book:with:colons",
        targetChapter: 0,
        decidedAt: BASE.decidedAt,
        performedBy: "prop/with/slash",
        droppedChapters: [1],
      },
      {
        bookId: "a\\b",
        targetChapter: 99,
        decidedAt: BASE.decidedAt,
        performedBy: "x..y",
        droppedChapters: [100],
      },
      {
        bookId: "nul\0ish",
        targetChapter: 1,
        decidedAt: BASE.decidedAt,
        performedBy: "ok",
        droppedChapters: [],
      },
    ];
    for (const args of samples) {
      const id = buildRewindTransactionId(args);
      expect(isManifestSafeTxId(id)).toBe(true);
      expect(id.includes(":")).toBe(false);
      expect(id.includes("/")).toBe(false);
      expect(id.includes("\\")).toBe(false);
      expect(id.includes("..")).toBe(false);
      expect(id.includes("\0")).toBe(false);
    }
  });

  it("does not mutate caller args / droppedChapters array", () => {
    const dropped = [9, 5, 7];
    const args = {
      bookId: "book:immutable",
      targetChapter: 2,
      decidedAt: BASE.decidedAt,
      performedBy: "user",
      droppedChapters: dropped,
    };
    const snap = structuredClone(args);
    buildRewindTransactionId(args);
    expect(args).toEqual(snap);
    expect(dropped).toEqual([9, 5, 7]);
  });
});
