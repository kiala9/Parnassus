import { architectTools } from "@muses/writing-tools";
import { loadPrompt } from "@muses/writing-prompts";
import { describe, expect, it } from "vitest";

/**
 * The loader test can only compare the prompt against hand-typed strings, so a
 * typo there (`submit_storyframe`) stays green while the model can never call
 * the tool. This one asserts against the registry the loop actually offers.
 */
describe("architect prompt ↔ tool registry", () => {
  const prompt = loadPrompt({
    agent: "architect",
    language: "zh",
    domain: "webnovel",
    version: "latest",
  }).systemPrompt;

  it("names every registered tool verbatim", () => {
    for (const tool of architectTools) {
      expect(prompt, `prompt must name ${tool.name}`).toContain(tool.name);
    }
  });

  it("teaches the tools in the order the loop enforces", () => {
    const positions = architectTools.map((tool) => prompt.indexOf(tool.name));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("does not advertise a tool that is not registered", () => {
    const advertised = [...prompt.matchAll(/submit_[a-z_]+/g)].map((m) => m[0]);
    const registered = new Set(architectTools.map((tool) => tool.name));
    for (const name of new Set(advertised)) {
      expect(registered.has(name), `prompt names unregistered tool ${name}`).toBe(true);
    }
  });
});
