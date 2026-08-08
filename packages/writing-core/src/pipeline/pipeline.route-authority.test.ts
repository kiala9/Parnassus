import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type {
  AgentName,
  PipelinePhase,
  RouterConfig,
} from "@muses/writing-contracts";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";

const ROUTER_CONFIG: RouterConfig = {
  schemaVersion: 2,
  agents: {},
  defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
  allowStyleClassMixing: false,
};

describe("Pipeline Phase -1 route authority", () => {
  it("does not copy the current cycle chapterTag into a normal agent RouteQuery", async () => {
    const router = new Router(ROUTER_CONFIG);
    const resolve = vi.spyOn(router, "resolve");
    const alternates = vi.spyOn(router, "alternates");
    const registry = new AgentRegistry();
    registry.register({ name: "planner", invoke: async () => ({ body: "OUTLINE" }) });
    const pipeline = new Pipeline({
      bus: new EventBus(),
      router,
      snapshotStore: new InMemorySnapshotStore(),
      registry,
      runtime: new MockAgentRuntime(),
      bookId: "book-1",
    });

    pipeline.beginChapter(7, "climax");
    const invokeAgent = (
      pipeline as unknown as {
        invokeAgent(
          name: AgentName,
          stage: PipelinePhase,
          input: unknown,
        ): Promise<unknown>;
      }
    ).invokeAgent.bind(pipeline);

    await invokeAgent("planner", "planning", {});

    expect(resolve).toHaveBeenCalledWith({ agent: "planner", chapterNumber: 7 });
    expect(alternates).toHaveBeenCalledWith({ agent: "planner", chapterNumber: 7 });
  });

  it("keeps every Pipeline RouteQuery construction independent of currentChapterTag", () => {
    const source = readFileSync(new URL("./pipeline.ts", import.meta.url), "utf8");

    expect(source).not.toMatch(/queryArgs\.chapterTag/);
    expect(source).not.toMatch(/chapterTag:\s*this\.currentChapterTag/);
  });
});
