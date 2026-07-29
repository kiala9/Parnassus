import { describe, expect, it, vi } from "vitest";

vi.mock("@muses/writing-formats", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@muses/writing-formats")>();
  return {
    ...actual,
    encodeStoryFrameDocumentV2: vi.fn(() => {
      throw new Error("synthetic story serializer failure");
    }),
    serializeHookDocument: vi.fn(() => {
      throw new Error("synthetic hook serializer failure");
    }),
    serializeVolumeMapDocument: vi.fn(() => {
      throw new Error(`synthetic volume serializer failure ${"x".repeat(500)}`);
    }),
  };
});

import { runTool } from "../index.js";
import {
  submitPendingHooksTool,
  submitStoryFrameTool,
  submitVolumeMapTool,
} from "./index.js";
import {
  fiveVolumes,
  healthyHooks,
  sixPrinciples,
  storyFrame,
  storyFrameSubmission,
} from "./test-fixtures.js";

describe("submit_* serializer fallback", () => {
  it("submit_volume_map converts an unknown serializer throw to a capped ToolOutcome", () => {
    const outcome = runTool(submitVolumeMapTool, {
      volumes: fiveVolumes,
      pacingPrinciples: sixPrinciples,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("volume_map");
    expect(outcome.errors[0]!.expected).toBe("可序列化的文档");
    expect(outcome.errors[0]!.got.length).toBeLessThanOrEqual(200);
  });

  it("submit_story_frame converts an unknown serializer throw to ToolOutcome", () => {
    const outcome = runTool(submitStoryFrameTool, storyFrameSubmission);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("story_frame");
  });

  it("submit_pending_hooks converts an unknown serializer throw to ToolOutcome", () => {
    // Must clear the generation depth floor, or the thin-hooks error masks the
    // serializer failure this test is about.
    const outcome = runTool(submitPendingHooksTool, { hooks: healthyHooks() });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("pending_hooks");
  });
});
