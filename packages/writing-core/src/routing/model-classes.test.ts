import { describe, expect, it } from "vitest";
import { modelClassOf } from "./model-classes.js";

describe("modelClassOf", () => {
  it("classifies OpenCode Go DeepSeek V4 model ids", () => {
    expect(modelClassOf("deepseek-v4-flash")).toBe("mini");
    expect(modelClassOf("deepseek-v4-pro")).toBe("opus");
    expect(modelClassOf("opencode-go/deepseek-v4-flash")).toBe("mini");
  });
});
