import { describe, expect, it } from "vitest";
import {
  adaptLegacyVolumeMap,
  parseVolumeMapDocument,
  repairVolumeMapDocument,
  serializeVolumeMapDocument,
} from "./index.js";

const VOLUME_DOCUMENT = {
  volumes: [
    {
      id: "V001",
      title: "潮起",
      theme: "名与遗忘。",
      emotionalArc: "窒息 → 试探 → 第一次反抗。",
      objective: "取得离港资格。",
      keyResults: ["获得剑名", "查清测潮碑异常", "建立第一批盟友"],
      bridgePromise: "下一卷进入远海。",
      irreversibleEvent: "主角之名被海眼记录。",
    },
    {
      id: "V002",
      title: "远海",
      theme: "选择与代价。",
      emotionalArc: "兴奋 → 失重 → 承担。",
      objective: "穿过无名潮。",
      keyResults: ["组成船队", "识破假航标", "抵达浮岛"],
      bridgePromise: "下一卷进入海眼。",
      irreversibleEvent: "旧港航路永久关闭。",
    },
  ],
  pacingPrinciples: ["前三章一个小高潮。", "每卷至少一次关系逆转。"],
};

const CANONICAL_VOLUME_MAP = `---VOLUME---
id: V001
title: 潮起
---THEME---
名与遗忘。
---EMOTIONAL_ARC---
窒息 → 试探 → 第一次反抗。
---OBJECTIVE---
取得离港资格。
---KEY_RESULTS---
1. 获得剑名
2. 查清测潮碑异常
3. 建立第一批盟友
---BRIDGE_PROMISE---
下一卷进入远海。
---IRREVERSIBLE_EVENT---
主角之名被海眼记录。
---END_VOLUME---

---VOLUME---
id: V002
title: 远海
---THEME---
选择与代价。
---EMOTIONAL_ARC---
兴奋 → 失重 → 承担。
---OBJECTIVE---
穿过无名潮。
---KEY_RESULTS---
1. 组成船队
2. 识破假航标
3. 抵达浮岛
---BRIDGE_PROMISE---
下一卷进入海眼。
---IRREVERSIBLE_EVENT---
旧港航路永久关闭。
---END_VOLUME---

---PACING_PRINCIPLES---
1. 前三章一个小高潮。
2. 每卷至少一次关系逆转。
---END_VOLUME_MAP---`;

describe("VolumeMapDocumentV1 codec", () => {
  it("strict-parses and emits the confirmed sentinel v1 syntax", () => {
    const parsed = parseVolumeMapDocument(CANONICAL_VOLUME_MAP);
    expect(parsed.document).toEqual(VOLUME_DOCUMENT);
    expect(serializeVolumeMapDocument(parsed.document)).toBe(CANONICAL_VOLUME_MAP);
    expect(parsed.sourceMap.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: { section: "volume_map", volumeId: "V001", field: "objective" },
        }),
        expect.objectContaining({
          target: { section: "volume_map", volumeId: "V001", list: "keyResults", index: 1 },
        }),
        expect.objectContaining({
          target: { section: "volume_map", list: "pacingPrinciples", index: 0 },
        }),
      ]),
    );
  });

  it("round-trips prose lines that exactly equal any sentinel", () => {
    const document = structuredClone(VOLUME_DOCUMENT);
    document.volumes[0]!.theme = "第一层\n---OBJECTIVE---\n---END_VOLUME---\n最后一层";
    document.pacingPrinciples[0] = "---VOLUME---";

    const serialized = serializeVolumeMapDocument(document);
    expect(serialized).toContain("\\---OBJECTIVE---\n\\---END_VOLUME---");
    expect(serialized).toContain("1. \\---VOLUME---");
    expect(parseVolumeMapDocument(serialized).document).toEqual(document);
  });

  it("rejects duplicate IDs, conflicting fields, and unmarked prose", () => {
    expect(() =>
      parseVolumeMapDocument(CANONICAL_VOLUME_MAP.replace("id: V002", "id: V001")),
    ).toThrow(/duplicate.*V001/i);

    const conflicting = CANONICAL_VOLUME_MAP.replace(
      "---OBJECTIVE---\n取得离港资格。",
      "---OBJECTIVE---\n取得离港资格。\n---OBJECTIVE---\n另一个目标。",
    );
    expect(repairVolumeMapDocument(conflicting).status).toBe("invalid");

    expect(repairVolumeMapDocument(`无法归属的序言\n${CANONICAL_VOLUME_MAP}`).status).toBe(
      "needs_input",
    );

    const multilineTitle = structuredClone(VOLUME_DOCUMENT);
    multilineTitle.volumes[0]!.title = "潮起\n潮落";
    expect(() => serializeVolumeMapDocument(multilineTitle)).toThrow(/title.*single line/i);

    const multilineListItem = structuredClone(VOLUME_DOCUMENT);
    multilineListItem.volumes[0]!.keyResults[0] = "获得剑名\n并刻入石碑";
    expect(() => serializeVolumeMapDocument(multilineListItem)).toThrow(/list items.*single line/i);
  });

  it("repairs marker case, outer fences, unique end marker, lists, and a missing ID", () => {
    const repairable = `\`\`\`text
---volume---
id:
title: 潮起
---theme---
名与遗忘。
---emotional_arc---
压抑 → 反抗。
---objective---
取得离港资格。
---key_results---
- 获得剑名
- 查清测潮碑异常
---bridge_promise---
下一卷进入远海。
---irreversible_event---
主角之名被记录。
---end_volume---
---pacing_principles---
- 三章一转折。
\`\`\``;

    const result = repairVolumeMapDocument(repairable);
    expect(result.status).toBe("repaired");
    expect(result.document?.volumes[0]?.id).toBe("V001");
    expect(result.document?.volumes[0]?.keyResults).toEqual([
      "获得剑名",
      "查清测潮碑异常",
    ]);
    expect(result.canonical).toMatch(/---END_VOLUME_MAP---$/);
    expect(result.sourceMap.contentHash).toBe(result.afterHash);
    expect(result.operations.map((operation) => operation.kind)).toEqual(
      expect.arrayContaining([
        "remove_code_fence",
        "normalize_marker",
        "normalize_list_marker",
        "assign_id",
        "insert_end_marker",
      ]),
    );
    expect(repairVolumeMapDocument(result.canonical!).status).toBe("valid");
  });

  it("inserts a uniquely located per-volume end marker without changing narrative whitespace", () => {
    const missingFirstEnd = CANONICAL_VOLUME_MAP.replace(
      "---END_VOLUME---\n\n---VOLUME---",
      "---VOLUME---",
    );
    const result = repairVolumeMapDocument(missingFirstEnd);

    expect(result.status).toBe("repaired");
    expect(result.document).toEqual(VOLUME_DOCUMENT);
    expect(result.operations).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "insert_end_marker", marker: "---END_VOLUME---" })]),
    );

    const ambiguousBlank = CANONICAL_VOLUME_MAP.replace("---END_VOLUME---", "");
    const ambiguousResult = repairVolumeMapDocument(ambiguousBlank);
    expect(ambiguousResult.status).toBe("needs_input");
    expect(ambiguousResult.originalSource).toBe(ambiguousBlank);
  });

  it("does not promote a marker-shaped lowercase prose line outside the expected structure slot", () => {
    const source = CANONICAL_VOLUME_MAP.replace(
      "名与遗忘。",
      "名与遗忘。\n---theme---\n这仍是主题正文。",
    );
    const result = repairVolumeMapDocument(source);

    expect(result.status).toBe("valid");
    expect(result.document?.volumes[0]?.theme).toBe(
      "名与遗忘。\n---theme---\n这仍是主题正文。",
    );
  });

  it("returns needs_input when narrative content is missing", () => {
    const result = repairVolumeMapDocument(
      CANONICAL_VOLUME_MAP.replace("---THEME---\n名与遗忘。", "---THEME---"),
    );
    expect(result.status).toBe("needs_input");
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ volumeId: "V001", field: "theme" })]),
    );
    expect(result.partialDocument?.volumes?.[0]).toEqual(
      expect.objectContaining({ id: "V001", objective: "取得离港资格。" }),
    );
  });
});

describe("legacy volume map adapter", () => {
  it("projects uniquely labelled legacy Markdown without discarding prose", () => {
    const legacy = `## 第一卷：潮起
### 主题
名与遗忘。
### 情绪弧
压抑到反抗。
### 核心目标
取得离港资格。
### 关键结果
1. 获得剑名
2. 查清测潮碑异常
### 桥接承诺
下一卷进入远海。
### 不可逆事件
主角之名被记录。

## 节奏原则
1. 三章一转折。`;

    const adapted = adaptLegacyVolumeMap(legacy);
    expect(adapted.status).toBe("repaired");
    expect(adapted.document).toEqual({
      volumes: [
        {
          id: "V001",
          title: "潮起",
          theme: "名与遗忘。",
          emotionalArc: "压抑到反抗。",
          objective: "取得离港资格。",
          keyResults: ["获得剑名", "查清测潮碑异常"],
          bridgePromise: "下一卷进入远海。",
          irreversibleEvent: "主角之名被记录。",
        },
      ],
      pacingPrinciples: ["三章一转折。"],
    });
    expect(parseVolumeMapDocument(adapted.canonical!).document).toEqual(adapted.document);
  });

  it("projects legacy key results expressed as separately labelled blocks", () => {
    const legacy = `## 第一卷：潮起
### 主题
名与遗忘。
### 情绪弧
压抑到反抗。
### 核心目标
取得离港资格。
### Key Result 1
获得剑名。
### 关键结果 2
查清测潮碑异常。
### 桥接承诺
下一卷进入远海。
### 不可逆事件
主角之名被记录。

## 节奏原则
1. 三章一转折。`;

    const adapted = adaptLegacyVolumeMap(legacy);
    expect(adapted.status).toBe("repaired");
    expect(adapted.document?.volumes[0]?.keyResults).toEqual([
      "获得剑名。",
      "查清测潮碑异常。",
    ]);
  });

  it("fails closed when legacy prose cannot be uniquely segmented", () => {
    const result = adaptLegacyVolumeMap("第一卷发生了许多事，但没有可定位字段。");
    expect(result.status).toBe("needs_input");
    expect(result.document).toBeUndefined();
  });
});
