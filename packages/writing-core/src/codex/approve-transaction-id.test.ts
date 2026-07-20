import { describe, expect, it } from "vitest";
import {
  APPROVE_TRANSACTION_ID_HEX_LENGTH,
  APPROVE_TRANSACTION_ID_PREFIX,
  ApproveTransactionIdError,
  buildApproveTransactionId,
} from "./approve-transaction-id.js";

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

describe("buildApproveTransactionId", () => {
  it("is stable for the same inputs", () => {
    const args = {
      bookId: "book:demo",
      chapter: 12,
      proposalId: "prop:abc",
    } as const;
    const a = buildApproveTransactionId(args);
    const b = buildApproveTransactionId({ ...args });
    expect(a).toBe(b);
    expect(a.startsWith(APPROVE_TRANSACTION_ID_PREFIX)).toBe(true);
    expect(a.slice(APPROVE_TRANSACTION_ID_PREFIX.length)).toMatch(
      new RegExp(`^[0-9a-f]{${APPROVE_TRANSACTION_ID_HEX_LENGTH}}$`),
    );
    expect(a).toHaveLength(
      APPROVE_TRANSACTION_ID_PREFIX.length + APPROVE_TRANSACTION_ID_HEX_LENGTH,
    );
    expect(isManifestSafeTxId(a)).toBe(true);
  });

  it("length-prefix prevents delimiter collisions (a|bc vs ab|c)", () => {
    const left = buildApproveTransactionId({
      bookId: "a",
      chapter: 1,
      proposalId: "bc",
    });
    const right = buildApproveTransactionId({
      bookId: "ab",
      chapter: 1,
      proposalId: "c",
    });
    expect(left).not.toBe(right);

    const leftBook = buildApproveTransactionId({
      bookId: "a|bc",
      chapter: 0,
      proposalId: "x",
    });
    const rightBook = buildApproveTransactionId({
      bookId: "a",
      chapter: 0,
      proposalId: "|bcx",
    });
    expect(leftBook).not.toBe(rightBook);
  });

  it("treats Unicode by UTF-8 bytes (stable; combining sequences distinct from precomposed when bytes differ)", () => {
    const nfc = buildApproveTransactionId({
      bookId: "café",
      chapter: 1,
      proposalId: "p",
    });
    const nfd = buildApproveTransactionId({
      bookId: "cafe\u0301",
      chapter: 1,
      proposalId: "p",
    });
    expect(nfc).not.toBe(nfd);

    // Valid surrogate pair (emoji) is accepted and stable.
    const zh = buildApproveTransactionId({
      bookId: "书:卷一",
      chapter: 3,
      proposalId: "提案-🐉",
    });
    expect(zh).toBe(
      buildApproveTransactionId({
        bookId: "书:卷一",
        chapter: 3,
        proposalId: "提案-🐉",
      }),
    );
    expect(isManifestSafeTxId(zh)).toBe(true);
  });

  it("fail-closed on unpaired surrogates (D800 vs D801 must not collide via U+FFFD)", () => {
    // Lone high surrogates — Buffer.from would both become U+FFFD and collide.
    const d800 = "\uD800";
    const d801 = "\uD801";
    expect(() =>
      buildApproveTransactionId({
        bookId: d800,
        chapter: 0,
        proposalId: "p",
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "malformed_unicode",
        name: "ApproveTransactionIdError",
      }),
    );
    expect(() =>
      buildApproveTransactionId({
        bookId: d801,
        chapter: 0,
        proposalId: "p",
      }),
    ).toThrowError(expect.objectContaining({ code: "malformed_unicode" }));

    // Lone low surrogate
    expect(() =>
      buildApproveTransactionId({
        bookId: "ok",
        chapter: 0,
        proposalId: "\uDC00",
      }),
    ).toThrowError(expect.objectContaining({ code: "malformed_unicode" }));

    // High without low (truncated pair at end)
    expect(() =>
      buildApproveTransactionId({
        bookId: "x\uD800",
        chapter: 0,
        proposalId: "p",
      }),
    ).toThrow(ApproveTransactionIdError);

    // Valid pair still works (U+1F600 😀)
    expect(() =>
      buildApproveTransactionId({
        bookId: "\uD83D\uDE00",
        chapter: 0,
        proposalId: "p",
      }),
    ).not.toThrow();
  });

  it("changes when any field changes", () => {
    const base = {
      bookId: "book:1",
      chapter: 5,
      proposalId: "prop:1",
    };
    const id = buildApproveTransactionId(base);
    expect(
      buildApproveTransactionId({ ...base, bookId: "book:2" }),
    ).not.toBe(id);
    expect(
      buildApproveTransactionId({ ...base, chapter: 6 }),
    ).not.toBe(id);
    expect(
      buildApproveTransactionId({ ...base, proposalId: "prop:2" }),
    ).not.toBe(id);
  });

  it("rejects empty / non-string bookId and proposalId", () => {
    expect(() =>
      buildApproveTransactionId({
        bookId: "",
        chapter: 0,
        proposalId: "p",
      }),
    ).toThrowError(
      expect.objectContaining({
        code: "invalid_field",
        name: "ApproveTransactionIdError",
      }),
    );
    expect(() =>
      buildApproveTransactionId({
        bookId: "b",
        chapter: 0,
        proposalId: "",
      }),
    ).toThrow(ApproveTransactionIdError);

    expect(() =>
      buildApproveTransactionId({
        bookId: 1 as unknown as string,
        chapter: 0,
        proposalId: "p",
      }),
    ).toThrow(/bookId/);
  });

  it("accepts all non-negative safe integers for chapter (u64 BE), rejects unsafe", () => {
    const base = { bookId: "b", proposalId: "p" };

    const c0 = buildApproveTransactionId({ ...base, chapter: 0 });
    const c32 = buildApproveTransactionId({ ...base, chapter: 2 ** 32 });
    const c32p1 = buildApproveTransactionId({ ...base, chapter: 2 ** 32 + 1 });
    const cMax = buildApproveTransactionId({
      ...base,
      chapter: Number.MAX_SAFE_INTEGER,
    });
    // Distinct encodings across the old uint32 boundary and up to MAX_SAFE_INTEGER.
    expect(new Set([c0, c32, c32p1, cMax]).size).toBe(4);
    expect(isManifestSafeTxId(cMax)).toBe(true);

    expect(() =>
      buildApproveTransactionId({ ...base, chapter: -1 }),
    ).toThrowError(expect.objectContaining({ code: "invalid_chapter" }));
    expect(() =>
      buildApproveTransactionId({ ...base, chapter: 1.5 }),
    ).toThrowError(expect.objectContaining({ code: "invalid_chapter" }));
    expect(() =>
      buildApproveTransactionId({ ...base, chapter: Number.NaN }),
    ).toThrowError(expect.objectContaining({ code: "invalid_chapter" }));
    expect(() =>
      buildApproveTransactionId({
        ...base,
        chapter: Number.MAX_SAFE_INTEGER + 1,
      }),
    ).toThrowError(expect.objectContaining({ code: "invalid_chapter" }));
  });

  it("output never contains ManifestStore-forbidden characters", () => {
    const samples = [
      { bookId: "book:with:colons", chapter: 0, proposalId: "prop/with/slash" },
      { bookId: "a\\b", chapter: 99, proposalId: "x..y" },
      { bookId: "nul\0ish", chapter: 1, proposalId: "ok" },
    ];
    for (const args of samples) {
      const id = buildApproveTransactionId(args);
      expect(isManifestSafeTxId(id)).toBe(true);
      expect(id.includes(":")).toBe(false);
      expect(id.includes("/")).toBe(false);
      expect(id.includes("\\")).toBe(false);
      expect(id.includes("..")).toBe(false);
      expect(id.includes("\0")).toBe(false);
    }
  });

  it("does not mutate caller args", () => {
    const args = {
      bookId: "book:immutable",
      chapter: 2,
      proposalId: "prop:immutable",
    };
    const snap = structuredClone(args);
    buildApproveTransactionId(args);
    expect(args).toEqual(snap);
  });
});
