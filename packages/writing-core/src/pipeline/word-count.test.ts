import { describe, expect, it } from "vitest";
import { countChineseLikeWords } from "./word-count.js";

describe("countChineseLikeWords", () => {
  it("counts each CJK char as one word", () => {
    expect(countChineseLikeWords("他知道夜色深了")).toBe(7);
  });

  it("counts each latin/alnum run as one word", () => {
    expect(countChineseLikeWords("AI 模型 gpt-5 上线了")).toBe(7);
  });

  it("ignores punctuation and whitespace", () => {
    expect(countChineseLikeWords("……——！？\n\n  ")).toBe(0);
  });

  it("empty string counts zero", () => {
    expect(countChineseLikeWords("")).toBe(0);
  });
});
