import type { Tool } from "@earendil-works/pi-ai";
import * as z from "zod";
import type { MusesToolDefinition } from "./define-tool.js";

/**
 * pi-ai 的 Tool.parameters 名义上是 typebox TSchema，实际只被序列化成 JSON
 * Schema 发给 provider（见 writing-core/src/bible/bible-read-tools.ts 的
 * objectSchema 同款 cast）。$schema 键部分 provider 会报错，先剥掉。
 */
export function toPiAiTool<TParams>(tool: MusesToolDefinition<TParams>): Tool {
  const schema = z.toJSONSchema(tool.params as unknown as z.ZodType) as Record<string, unknown>;
  delete schema["$schema"];
  return {
    name: tool.name,
    description: tool.description,
    parameters: schema as unknown as Tool["parameters"],
  };
}

/**
 * MCP 出口占位。tool 定义本身是传输无关的，接 MCP 时在这里加转换即可，
 * 不要在别处重新定义一套 tool。
 */
export function toMcpTool<TParams>(_tool: MusesToolDefinition<TParams>): never {
  throw new Error("toMcpTool: MCP transport not implemented yet");
}
