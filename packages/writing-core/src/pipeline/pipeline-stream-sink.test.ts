import { describe, it, expect } from "vitest";
import type { AgentDelta } from "../index.js";
import type { AgentContext } from "./agent-registry.js";

// Locks the AgentDelta type + onAgentDelta slot on AgentContext. The full
// Pipeline.setStreamSink → ctx threading is exercised end-to-end in the
// BaseAgent streaming test (Task 7) with a mock runtime.
describe("Pipeline stream sink threading", () => {
  it("AgentContext carries an optional onAgentDelta", () => {
    const seen: AgentDelta[] = [];
    const ctx = {
      onAgentDelta: (d: AgentDelta) => seen.push(d),
    } as unknown as AgentContext;
    ctx.onAgentDelta?.({ agent: "writer", stage: "writing", kind: "text", delta: "夜" });
    expect(seen).toEqual([{ agent: "writer", stage: "writing", kind: "text", delta: "夜" }]);
  });
});
