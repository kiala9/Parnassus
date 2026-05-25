import { describe, expect, it } from "vitest";
import { MockProvider } from "./mock-provider.js";

const baseOptions = {
  provider: "mock",
  model: "mock-model",
  temperature: 0.7,
};

describe("MockProvider", () => {
  it("returns a string responder wrapped in an LLMResponse", async () => {
    const provider = new MockProvider().when(() => true, "hello world");
    const res = await provider.chat(
      [{ role: "user", content: "anything" }],
      baseOptions,
    );
    expect(res.content).toBe("hello world");
    expect(res.provider).toBe("mock");
    expect(res.model).toBe("mock-model");
    expect(res.usage).toBeDefined();
  });

  it("supports function responders that inspect the request", async () => {
    const provider = new MockProvider().when(
      () => true,
      (req) => `echo: ${req.messages[0]?.content}`,
    );
    const res = await provider.chat(
      [{ role: "user", content: "ping" }],
      baseOptions,
    );
    expect(res.content).toBe("echo: ping");
  });

  it("dispatches via whenAgent sugar", async () => {
    const provider = new MockProvider()
      .whenAgent("你是事实抓取专家", "extractor response")
      .whenAgent("你是状态对账师", "reconciler response");

    const extractorRes = await provider.chat(
      [
        {
          role: "system",
          content: "你是事实抓取专家。只看本章正文，提取事实候选。",
        },
        { role: "user", content: "正文内容" },
      ],
      baseOptions,
    );
    expect(extractorRes.content).toBe("extractor response");

    const reconcilerRes = await provider.chat(
      [
        { role: "system", content: "你是状态对账师。读候选池 + 旧 truth。" },
        { role: "user", content: "candidates + truth" },
      ],
      baseOptions,
    );
    expect(reconcilerRes.content).toBe("reconciler response");
  });

  it("dispatches via whenModel for routing tests", async () => {
    const provider = new MockProvider()
      .whenModel("opus", "opus output")
      .whenModel("sonnet", "sonnet output");
    const opusRes = await provider.chat(
      [{ role: "user", content: "x" }],
      { ...baseOptions, model: "opus" },
    );
    expect(opusRes.content).toBe("opus output");
    const sonnetRes = await provider.chat(
      [{ role: "user", content: "x" }],
      { ...baseOptions, model: "sonnet" },
    );
    expect(sonnetRes.content).toBe("sonnet output");
  });

  it("throws (no silent fallback) when no handler matches", async () => {
    const provider = new MockProvider();
    await expect(
      provider.chat([{ role: "user", content: "x" }], baseOptions),
    ).rejects.toThrow(/no matching handler/i);
  });

  it("uses the first matching handler when multiple match", async () => {
    const provider = new MockProvider()
      .when(() => true, "first")
      .when(() => true, "second");
    const res = await provider.chat(
      [{ role: "user", content: "x" }],
      baseOptions,
    );
    expect(res.content).toBe("first");
  });
});

describe("MockProvider — AbortSignal (P3-2-1.5)", () => {
  it("rejects with AbortError when signal is pre-aborted", async () => {
    const provider = new MockProvider().when(() => true, "ok");
    const controller = new AbortController();
    controller.abort();

    await expect(
      provider.chat(
        [{ role: "user", content: "hi" }],
        { ...baseOptions, signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects with AbortError when signal aborts during responder", async () => {
    const provider = new MockProvider().when(
      () => true,
      () =>
        new Promise<string>((resolve) => {
          setTimeout(() => resolve("ok"), 50);
        }),
    );
    const controller = new AbortController();

    const call = provider.chat(
      [{ role: "user", content: "hi" }],
      { ...baseOptions, signal: controller.signal },
    );
    setTimeout(() => controller.abort(), 5);

    await expect(call).rejects.toMatchObject({ name: "AbortError" });
  });

  it("does not abort when signal is not provided", async () => {
    const provider = new MockProvider().when(() => true, "ok");

    const response = await provider.chat(
      [{ role: "user", content: "hi" }],
      baseOptions,
    );

    expect(response.content).toBe("ok");
  });
});
