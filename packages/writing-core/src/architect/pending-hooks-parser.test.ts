import { describe, expect, it } from "vitest";
import { parsePendingHooksTable } from "./pending-hooks-parser.js";

const GOOD_TABLE = `
初始伏笔池（Markdown 表）：

| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 父亲名字旁的红点 | mystery | planted | 0 | 0 | 解释红点含义并把父亲案卷扩到完整真相 | mid-arc | true | 起手即埋 |
| H002 | 守门师兄的真实身份 | mystery | planted | 0 | 0 | 揭示其与主角父辈的关系 | slow-burn | true |  |
| H003 | 杂役院月供制度 | promise | planted | 0 | 0 | 主角推动制度改革 | endgame | false | 长线伏笔 |
`;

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

  it("returns an empty array when no table is present", () => {
    expect(parsePendingHooksTable("Architect produced no hooks yet.\n")).toEqual([]);
  });

  it("returns an empty array on a header-only table", () => {
    const table = `
| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
`;
    expect(parsePendingHooksTable(table)).toEqual([]);
  });

  it("tolerates 'lastAdvancedChapter' as alternative column name", () => {
    const table = `
| hook_id | description | type | status | startChapter | lastAdvancedChapter | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 备用列名 | mystery | planted | 0 | 0 | x | mid-arc | true |  |
`;
    expect(parsePendingHooksTable(table)).toHaveLength(1);
  });

  it("uses notes as description fallback when description cell is empty but column present", () => {
    const table = `
| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 |   | mystery | planted | 0 | 0 | x | mid-arc | true | 后备描述 |
`;
    const hooks = parsePendingHooksTable(table);
    expect(hooks[0]?.description).toBe("后备描述");
  });
});

describe("parsePendingHooksTable — refusal", () => {
  it("throws when required column is missing", () => {
    const table = `
| hook_id | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | mystery | planted | 0 | 0 | x | mid-arc | true |  |
`;
    expect(() => parsePendingHooksTable(table)).toThrow(/description.*missing/i);
  });

  it("throws on an invalid status", () => {
    const table = `
| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | x | mystery | exploded | 0 | 0 | y | mid-arc | true |  |
`;
    expect(() => parsePendingHooksTable(table)).toThrow(/invalid status/i);
  });

  it("throws on an invalid payoffTiming", () => {
    const table = `
| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | x | mystery | planted | 0 | 0 | y | tomorrow | true |  |
`;
    expect(() => parsePendingHooksTable(table)).toThrow(/invalid payoffTiming/i);
  });

  it("throws on an invalid boolean for coreHook", () => {
    const table = `
| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | x | mystery | planted | 0 | 0 | y | mid-arc | maybe |  |
`;
    expect(() => parsePendingHooksTable(table)).toThrow(/boolean/i);
  });

  it("throws when hook_id is empty on a row", () => {
    const table = `
| hook_id | description | type | status | startChapter | lastAdvanced | expectedPayoff | payoffTiming | coreHook | notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
|  | x | mystery | planted | 0 | 0 | y | mid-arc | true |  |
`;
    expect(() => parsePendingHooksTable(table)).toThrow(/missing hook_id/i);
  });
});
