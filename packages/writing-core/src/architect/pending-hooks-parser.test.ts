import { describe, expect, it } from "vitest";
import { parsePendingHooksTable } from "./pending-hooks-parser.js";

const GOOD_TABLE = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 父亲名字旁的红点 | mystery | planted | 0 | 0 | 解释红点含义并把父亲案卷扩到完整真相 | mid-arc | true | 起手即埋 |
| H002 | 守门师兄的真实身份 | mystery | planted | 0 | 0 | 揭示其与主角父辈的关系 | slow-burn | true |  |
| H003 | 杂役院月供制度 | promise | planted | 0 | 0 | 主角推动制度改革 | endgame | false | 长线伏笔 |`;

describe("parsePendingHooksTable — happy path", () => {
  it("parses each row into a valid Hook", () => {
    const hooks = parsePendingHooksTable(GOOD_TABLE);
    expect(hooks).toHaveLength(3);
    const h1 = hooks[0]!;
    expect(h1.id).toBe("H001");
    expect(h1.description).toBe("父亲名字旁的红点");
    expect(h1.status).toBe("planted");
    expect(h1.coreHook).toBe(true);
    expect(h1.payoffTiming).toBe("mid-arc");
    expect(h1.promoted).toBe(false);
    expect(h1.dependsOn).toEqual([]);
    const h3 = hooks[2]!;
    expect(h3.coreHook).toBe(false);
    expect(h3.payoffTiming).toBe("endgame");
  });

  it("decodes canonical escaped cells through the shared format parser", () => {
    const table = GOOD_TABLE.replace(
      "父亲名字旁的红点",
      "门上刻着 A \\| B\\\\C",
    );

    expect(parsePendingHooksTable(table)[0]?.description).toBe("门上刻着 A | B\\C");
  });

  it("throws when no table is present", () => {
    expect(() => parsePendingHooksTable("Architect produced no hooks yet.\n")).toThrow();
  });

  it("returns an empty array on a header-only table", () => {
    const table = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`;
    expect(parsePendingHooksTable(table)).toEqual([]);
  });

  it("projects a deterministically repairable lastAdvancedChapter header", () => {
    const table = `| hook_id | description | type | status | startChapter | lastAdvancedChapter | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 备用列名 | mystery | planted | 0 | 0 | x | mid-arc | true |  |`;
    expect(parsePendingHooksTable(table)).toHaveLength(1);
  });

  it("rejects missing description instead of inventing it from notes", () => {
    const table = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 |   | mystery | planted | 0 | 0 | x | mid-arc | true | 后备描述 |`;
    expect(() => parsePendingHooksTable(table)).toThrow(/description.*missing/i);
  });
});

describe("parsePendingHooksTable — refusal", () => {
  it("throws when required column is missing", () => {
    const table = `| hook_id | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | mystery | planted | 0 | 0 | x | mid-arc | true |  |`;
    expect(() => parsePendingHooksTable(table)).toThrow(/ten-column contract/i);
  });

  it("throws on an invalid status", () => {
    const table = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | x | mystery | exploded | 0 | 0 | y | mid-arc | true |  |`;
    expect(() => parsePendingHooksTable(table)).toThrow(/invalid status/i);
  });

  it("throws on an invalid payoffTiming", () => {
    const table = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | x | mystery | planted | 0 | 0 | y | tomorrow | true |  |`;
    expect(() => parsePendingHooksTable(table)).toThrow(/invalid payoffTiming/i);
  });

  it("throws on an invalid boolean for coreHook", () => {
    const table = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | x | mystery | planted | 0 | 0 | y | mid-arc | maybe |  |`;
    expect(() => parsePendingHooksTable(table)).toThrow(/recognizable boolean/i);
  });

  it("assigns a stable ID when a new row is missing hook_id", () => {
    const table = `| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
|  | x | mystery | planted | 0 | 0 | y | mid-arc | true |  |`;
    expect(parsePendingHooksTable(table)[0]?.id).toBe("H001");
  });

  it("rejects duplicate IDs through the shared format parser", () => {
    const table = `${GOOD_TABLE}\n${GOOD_TABLE.split("\n")[2]}`;
    expect(() => parsePendingHooksTable(table)).toThrow(/duplicate.*H001/i);
  });
});
