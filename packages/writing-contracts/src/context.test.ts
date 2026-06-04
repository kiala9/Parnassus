import { describe, it, expect } from "vitest";
import type { ContextItem, CompiledContext } from "./context.js";
import { ComposerSourceSchema } from "./events.js";

describe("PM-3 context types", () => {
  it("ContextItem is structurally usable", () => {
    const item: ContextItem = {
      layer: "long_term", sourceKind: "fact", sourceId: "f1",
      reason: "长期锚：世界规则核", excerpt: "灵脉不可逆流", priority: 100, tokensEstimate: 8,
    };
    expect(item.layer).toBe("long_term");
  });

  it("ComposerSource accepts new optional fields and still accepts the old shape", () => {
    const old = ComposerSourceSchema.parse({ kind: "note", label: "伏笔 H1" });
    expect(old.reason).toBeUndefined();
    const rich = ComposerSourceSchema.parse({
      kind: "note", label: "伏笔 H1", reason: "活跃伏笔 near_payoff", excerpt: "黑伞人身份", layer: "recent",
    });
    expect(rich.layer).toBe("recent");
  });
});
