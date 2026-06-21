import { describe, expect, it } from "vitest";

import {
  BookshelfCachedStatsSchema,
  BookshelfDiscoveryCandidateSchema,
  BookshelfEntrySchema,
  BookshelfImportRequestSchema,
  BookshelfImportResponseSchema,
  BookshelfStoreShapeSchema,
} from "./bookshelf.js";

describe("Bookshelf contracts", () => {
  it("round-trips the store shape and applies defaults", () => {
    const parsed = BookshelfStoreShapeSchema.parse({
      schemaVersion: 1,
      entries: {
        e1: {
          entryId: "e1",
          bookId: "book-1",
          path: "/books/one",
          title: "书一",
          genre: "玄幻",
          platform: "qidian",
          targetChapters: 120,
          chapterWordCount: 3000,
          synopsis: "故事简介",
          legacyBrief: "旧 brief",
          createdAt: "2026-06-19T00:00:00.000Z",
          lastOpenedAt: "2026-06-19T00:01:00.000Z",
          lastModifiedAt: "2026-06-19T00:02:00.000Z",
          lastScannedAt: "2026-06-19T00:03:00.000Z",
          cachedStats: {
            totalChapters: 3,
            totalWords: 9000,
            hasBookBible: true,
            hasCodex: false,
            currentChapter: null,
          },
          status: "missing",
        },
      },
    });

    expect(parsed.entries.e1?.favorite).toBe(false);
    expect(parsed.entries.e1?.tags).toEqual([]);
    expect(parsed.entries.e1?.cachedStats?.currentChapter).toBeNull();
    expect(parsed.entries.e1?.status).toBe("missing");
  });

  it("projects renderer entries without store-only fields", () => {
    const parsed = BookshelfEntrySchema.parse({
      entryId: "e1",
      bookId: "book-1",
      path: "/books/one",
      title: "书一",
      genre: "玄幻",
      platform: "qidian",
      targetChapters: 120,
      chapterWordCount: 3000,
      synopsis: "故事简介",
      legacyBrief: "旧 brief",
      createdAt: "2026-06-19T00:00:00.000Z",
      lastOpenedAt: "2026-06-19T00:01:00.000Z",
      lastModifiedAt: "2026-06-19T00:02:00.000Z",
      lastScannedAt: "2026-06-19T00:03:00.000Z",
      cachedStats: {
        totalChapters: 3,
        totalWords: 9000,
        hasBookBible: true,
        hasCodex: false,
        currentChapter: 2,
      },
      totalChapters: 3,
      totalWords: 9000,
      hasBookBible: true,
      hasCodex: false,
      currentChapter: 2,
    });

    expect("legacyBrief" in parsed).toBe(false);
    expect("cachedStats" in parsed).toBe(false);
    expect("lastScannedAt" in parsed).toBe(false);
    expect(parsed.totalChapters).toBe(3);
    expect(parsed.totalWords).toBe(9000);
    expect(parsed.hasBookBible).toBe(true);
    expect(parsed.hasCodex).toBe(false);
    expect(parsed.currentChapter).toBe(2);
  });

  it("keeps cached stats free of currentPhase", () => {
    const parsed = BookshelfCachedStatsSchema.parse({
      totalChapters: 1,
      totalWords: 3000,
      hasBookBible: false,
      hasCodex: false,
      currentChapter: null,
      currentPhase: "drafting",
    });

    expect("currentPhase" in parsed).toBe(false);
  });

  it("round-trips import request and response", () => {
    expect(BookshelfImportRequestSchema.parse({ paths: ["/books/one"] }).paths).toEqual([
      "/books/one",
    ]);

    const response = BookshelfImportResponseSchema.parse({
      imported: [{
        entryId: "e1",
        bookId: "book-1",
        path: "/books/one",
        title: "书一",
        genre: "玄幻",
        platform: "qidian",
        targetChapters: 120,
        chapterWordCount: 3000,
        createdAt: "2026-06-19T00:00:00.000Z",
        lastOpenedAt: "2026-06-19T00:01:00.000Z",
        lastModifiedAt: "2026-06-19T00:02:00.000Z",
        totalChapters: 0,
        totalWords: 0,
        hasBookBible: false,
        hasCodex: false,
        currentChapter: null,
      }],
      skipped: [{ path: "/bad", reason: "parse-error" }],
    });

    expect(response.imported).toHaveLength(1);
    expect(response.skipped[0]?.reason).toBe("parse-error");
  });

  it("allows discovery parse errors without metadata", () => {
    const parsed = BookshelfDiscoveryCandidateSchema.parse({
      bookJsonPath: "/books/bad/.swarm/book.json",
      alreadyIndexed: false,
      status: "parse-error",
      errorDetail: "bad json",
    });

    expect(parsed.metadata).toBeUndefined();
    expect(parsed.status).toBe("parse-error");
  });

  it("allows duplicate discovery candidates", () => {
    const parsed = BookshelfDiscoveryCandidateSchema.parse({
      bookJsonPath: "/books/copy/.swarm/book.json",
      alreadyIndexed: false,
      status: "duplicate",
      duplicateOf: "entry-1",
      metadata: {
        bookId: "book-1",
        title: "副本",
        genre: "玄幻",
        platform: "qidian",
        targetChapters: 120,
        chapterWordCount: 3000,
        createdAt: "2026-06-19T00:00:00.000Z",
      },
    });

    expect(parsed.status).toBe("duplicate");
    expect(parsed.duplicateOf).toBe("entry-1");
  });
});
