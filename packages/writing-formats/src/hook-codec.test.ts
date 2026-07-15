import { describe, expect, it } from "vitest";
import {
  parseHookDocument,
  repairHookDocument,
  serializeHookDocument,
} from "./index.js";

const CANONICAL_HOOKS = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 父亲名字旁的红点 | mystery | planted | 0 | 0 | 查清父亲案卷 | mid-arc | true | 起手即埋 |
| H002 | 守门师兄的真实身份 | identity | progressing | 1 | 3 | 揭示与父辈的关系 | slow-burn | false | 观察中 |`;

describe("HookDocumentV1 codec", () => {
  it("strict-parses and canonically serializes the existing ten-column GFM contract", () => {
    const parsed = parseHookDocument(CANONICAL_HOOKS);

    expect(parsed.document).toEqual([
      {
        id: "H001",
        description: "父亲名字旁的红点",
        type: "mystery",
        status: "planted",
        startChapter: 0,
        lastAdvancedChapter: 0,
        expectedPayoff: "查清父亲案卷",
        payoffTiming: "mid-arc",
        coreHook: true,
        notes: "起手即埋",
      },
      {
        id: "H002",
        description: "守门师兄的真实身份",
        type: "identity",
        status: "progressing",
        startChapter: 1,
        lastAdvancedChapter: 3,
        expectedPayoff: "揭示与父辈的关系",
        payoffTiming: "slow-burn",
        coreHook: false,
        notes: "观察中",
      },
    ]);
    expect(serializeHookDocument(parsed.document)).toBe(CANONICAL_HOOKS);
    expect(parsed.sourceMap.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: { section: "pending_hooks", recordId: "H001", field: "description" },
        }),
      ]),
    );
  });

  it("round-trips escaped pipes, backslashes, literal <br>, and multiline cells", () => {
    const document = [
      {
        id: "H001",
        description: " 门上刻着 A | B\\C ",
        type: "mystery",
        status: "planted" as const,
        startChapter: 0,
        lastAdvancedChapter: 0,
        expectedPayoff: "第一行\n第二行含 <br>",
        payoffTiming: "near-term" as const,
        coreHook: true,
        notes: "尾注 | 保留",
      },
    ];

    const serialized = serializeHookDocument(document);
    expect(serialized).toContain("A \\| B\\\\C");
    expect(serialized).toContain("&#32;门上刻着");
    expect(serialized).toContain("第一行<br>第二行含 &lt;br&gt;");
    expect(parseHookDocument(serialized).document).toEqual(document);
  });

  it("rejects duplicate IDs and missing narrative instead of inventing content", () => {
    const duplicate = `${CANONICAL_HOOKS}\n| H001 | 重复 | mystery | planted | 0 | 0 | 不得吞掉 | mid-arc | false |  |`;
    expect(() => parseHookDocument(duplicate)).toThrow(/duplicate.*H001/i);

    const missingNarrative = CANONICAL_HOOKS.replace("父亲名字旁的红点", "");
    const result = repairHookDocument(missingNarrative);
    expect(result.status).toBe("needs_input");
    expect(result.document).toBeUndefined();
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: "description" })]),
    );
    expect(result.partialDocument?.[0]).toEqual(
      expect.objectContaining({ id: "H001", description: "" }),
    );

    const invalidDocument = structuredClone(parseHookDocument(CANONICAL_HOOKS).document);
    invalidDocument[0]!.expectedPayoff = "";
    expect(() => serializeHookDocument(invalidDocument)).toThrow(/expectedPayoff.*missing/i);
  });

  it("repairs only unambiguous representation errors and missing new-draft IDs", () => {
    const repairable = `\uFEFF\`\`\`markdown\r
| HOOK_ID | DESCRIPTION | TYPE | STATUS | STARTCHAPTER | LASTADVANCED | EXPECTEDPAYOFF | PAYOFFTIMING | COREHOOK | NOTES |\r
| :-- | --: | --- | --- | --- | --- | --- | --- | --- | --- |\r
| | 门上的潮痕 | mystery | PLANTED | 01 | 0 | 潮痕指向旧港 | NEAR-TERM | YES | 初始钩子 |\r
\`\`\``;

    const result = repairHookDocument(repairable);
    expect(result.status).toBe("repaired");
    expect(result.document?.[0]).toEqual(
      expect.objectContaining({
        id: "H001",
        status: "planted",
        startChapter: 1,
        payoffTiming: "near-term",
        coreHook: true,
      }),
    );
    expect(result.operations.map((operation) => operation.kind)).toEqual(
      expect.arrayContaining([
        "remove_bom",
        "normalize_newlines",
        "remove_code_fence",
        "normalize_header",
        "normalize_separator",
        "assign_id",
        "normalize_enum",
        "normalize_integer",
        "normalize_boolean",
      ]),
    );
    expect(result.beforeHash).not.toBe(result.afterHash);
    expect(result.sourceMap.contentHash).toBe(result.afterHash);
    expect(repairHookDocument(result.canonical!).status).toBe("valid");
  });

  it("reconstructs a missing canonical header or separator only from ten-column rows", () => {
    const rows = CANONICAL_HOOKS.split("\n").slice(2).join("\n");
    const withoutHeader = `${CANONICAL_HOOKS.split("\n")[1]}\n${rows}`;
    const withoutSeparator = `${CANONICAL_HOOKS.split("\n")[0]}\n${rows}`;
    const withoutEither = rows;

    const headerResult = repairHookDocument(withoutHeader);
    expect(headerResult.status).toBe("repaired");
    expect(headerResult.operations.map((operation) => operation.kind)).toContain("normalize_header");
    expect(headerResult.document).toHaveLength(2);

    const separatorResult = repairHookDocument(withoutSeparator);
    expect(separatorResult.status).toBe("repaired");
    expect(separatorResult.operations.map((operation) => operation.kind)).toContain(
      "normalize_separator",
    );
    expect(separatorResult.document).toHaveLength(2);

    const bothResult = repairHookDocument(withoutEither);
    expect(bothResult.status).toBe("repaired");
    expect(bothResult.operations.map((operation) => operation.kind)).toEqual(
      expect.arrayContaining(["normalize_header", "normalize_separator"]),
    );
    expect(bothResult.document).toHaveLength(2);
  });

  it("does not treat unknown prose as an empty hook pool", () => {
    const result = repairHookDocument("Architect produced no hooks yet.");
    expect(result.status).toBe("needs_input");
    expect(result.document).toBeUndefined();
  });
});
