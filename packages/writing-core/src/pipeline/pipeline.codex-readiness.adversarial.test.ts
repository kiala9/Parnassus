import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyRuntimeState, type RouterConfig } from "@muses/writing-contracts";
import { CodexStore } from "../codex/fs-codex-store.js";
import { codexEntryFilename } from "../codex/codex-id.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function blockedStore(): CodexStore {
  const root = mkdtempSync(join(tmpdir(), "pipeline-codex-blocked-"));
  roots.push(root);
  const dir = join(root, ".swarm", "codex");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, codexEntryFilename("codex:glossary:broken")),
    "{broken",
    "utf8",
  );
  return CodexStore.load(root);
}

function harness() {
  const registry = new AgentRegistry();
  const architectInvoke = vi.fn(async () => ({
    storyFrame: "story",
    volumeMap: "volume",
    roles: "roles",
    bookRules: "rules",
    pendingHooks: "hooks",
  }));
  const architectStreaming = vi.fn(async () => ({ ok: true }));
  registry.register({
    name: "architect",
    invoke: architectInvoke,
    invokeStreaming: architectStreaming,
  } as never);
  const reviewerInvoke = vi.fn(async () => ({ passed: true }));
  registry.register({ name: "foundation-reviewer", invoke: reviewerInvoke } as never);
  const router = new Router({
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
    routes: [],
  } satisfies RouterConfig);
  const pipeline = new Pipeline({
    bookId: "book",
    initialState: emptyRuntimeState(),
    bus: new EventBus(),
    router,
    registry,
    runtime: new MockAgentRuntime(),
    snapshotStore: new InMemorySnapshotStore(),
    codexStore: blockedStore(),
  });
  return { pipeline, architectInvoke, architectStreaming, reviewerInvoke };
}

describe("Pipeline fails closed on corrupt canonical Codex truth", () => {
  it("blocks chapter entry synchronously", () => {
    const { pipeline } = harness();
    expect(() => pipeline.beginChapter(1)).toThrow(/generation blocked/i);
    expect(() => pipeline.skipPlanning(1)).toThrow(/generation blocked/i);
  });

  it("blocks createBook and every shared invokeAgent path before handler execution", async () => {
    const { pipeline, architectInvoke, reviewerInvoke } = harness();
    await expect(pipeline.createBook({})).rejects.toThrow(/generation blocked/i);
    await expect(
      pipeline.invokeFoundationReviewer({
        storyFrame: "story",
        volumeMap: "volume",
        roles: "roles",
        bookRules: "rules",
        pendingHooks: "hooks",
      }),
    ).rejects.toThrow(/generation blocked/i);
    expect(architectInvoke).not.toHaveBeenCalled();
    expect(reviewerInvoke).not.toHaveBeenCalled();
  });

  it("blocks the direct streaming Architect path before invokeStreaming", async () => {
    const { pipeline, architectStreaming } = harness();
    await expect(pipeline.streamArchitect({}, {}, undefined)).rejects.toThrow(
      /generation blocked/i,
    );
    expect(architectStreaming).not.toHaveBeenCalled();
  });
});
