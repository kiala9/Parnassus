import { apiFromRuntimeDescriptor } from "@muses/writing-core";
import type { RuntimeModelDescriptor } from "@muses/writing-core";
import { describe, expect, it } from "vitest";
import {
  ArchitectToolsUnsupportedError,
  apiSupportsTools,
} from "./architect-tool-capability.js";

describe("apiSupportsTools", () => {
  it("accepts the families whose pi-ai providers emit tool calls", () => {
    for (const api of [
      "anthropic-messages",
      "openai-completions",
      "openai-responses",
      "openai-codex-responses",
      "google-gemini-cli",
    ]) {
      expect(apiSupportsTools(api)).toBe(true);
    }
  });

  it("rejects unknown families", () => {
    expect(apiSupportsTools("some-custom-text-api")).toBe(false);
  });

  /**
   * 反假绿闸：白名单字符串若与 model-handle 实际解析出的 api 值拼写不一致
   * （如 "anthropic" vs "anthropic-messages"），上面两条测试照绿、线上全灭。
   * 这里不再手写 api 字符串，而是把 RuntimeModelDescriptor.transport 的**全部**
   * 取值喂给真实解析函数 apiFromRuntimeDescriptor，断言解析结果全部被白名单接受。
   */
  it("agrees with the api identifiers the real route resolution produces", () => {
    const transports: readonly RuntimeModelDescriptor["transport"][] = [
      "openai-chat",
      "openai-responses",
      "anthropic-messages",
      "google-gemini-cli",
    ];
    for (const transport of transports) {
      const api = apiFromRuntimeDescriptor({ transport, metadataStatus: "complete" });
      expect(apiSupportsTools(api), `transport ${transport} → api ${api}`).toBe(true);
    }
  });

  it("accepts the Codex OAuth remap the real resolver produces", () => {
    const api = apiFromRuntimeDescriptor(
      { transport: "openai-responses", metadataStatus: "complete" },
      "openai-codex",
    );
    expect(api).toBe("openai-codex-responses");
    expect(apiSupportsTools(api)).toBe(true);
  });
});

describe("ArchitectToolsUnsupportedError", () => {
  it("names the api and lists candidate models in the message when provided", () => {
    const error = new ArchitectToolsUnsupportedError("some-custom-text-api", [
      "anthropic/claude-opus-4-6",
      "opencode-go/glm-5.2",
    ]);
    expect(error.message).toContain("some-custom-text-api");
    expect(error.message).toContain("claude-opus-4-6");
    expect(error.message).toContain("glm-5.2");
  });

  it("still explains itself with an empty candidates list (agents-layer default)", () => {
    const error = new ArchitectToolsUnsupportedError("some-custom-text-api", []);
    expect(error.message).toContain("some-custom-text-api");
    expect(error.message).toMatch(/不支持|function calling/);
  });

  it("keeps api and candidates readable on the instance", () => {
    const error = new ArchitectToolsUnsupportedError("x-api", ["a/b"]);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ArchitectToolsUnsupportedError");
    expect(error.api).toBe("x-api");
    expect(error.candidates).toEqual(["a/b"]);
  });
});
