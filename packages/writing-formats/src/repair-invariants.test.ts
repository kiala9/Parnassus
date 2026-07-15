import { describe, expect, it } from "vitest";
import {
  collectHookNarrative,
  collectVolumeMapNarrative,
  repairHookDocument,
  repairVolumeMapDocument,
} from "./index.js";

describe("deterministic repair invariants", () => {
  it("preserves every Hook narrative leaf while canonicalizing representation", () => {
    const source = `| HOOK_ID | DESCRIPTION | TYPE | STATUS | STARTCHAPTER | LASTADVANCED | EXPECTEDPAYOFF | PAYOFFTIMING | COREHOOK | NOTES |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| H001 | 门上的潮痕 | mystery | PLANTED | 00 | 0 | 潮痕指向旧港 | MID-ARC | TRUE | 起手即埋 |`;
    const before = collectHookNarrative(source);
    const repaired = repairHookDocument(source);

    expect(repaired.status).toBe("repaired");
    expect(collectHookNarrative(repaired.canonical!)).toEqual(before);
  });

  it("preserves every VolumeMap narrative leaf while canonicalizing representation", () => {
    const source = `---volume---
id: V001
title: 潮起
---theme---
名与遗忘。
---emotional_arc---
压抑到反抗。
---objective---
取得离港资格。
---key_results---
- 获得剑名
- 查清异常
---bridge_promise---
下一卷进入远海。
---irreversible_event---
主角之名被记录。
---end_volume---
---pacing_principles---
- 三章一转折。
---end_volume_map---`;
    const before = collectVolumeMapNarrative(source);
    const repaired = repairVolumeMapDocument(source);

    expect(repaired.status).toBe("repaired");
    expect(collectVolumeMapNarrative(repaired.canonical!)).toEqual(before);
  });
});
