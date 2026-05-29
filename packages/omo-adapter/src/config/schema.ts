/**
 * MusesPluginConfig — the schema for `.opencode/muses.jsonc`.
 *
 * Keeps everything optional with sensible defaults so a user can start
 * with just `{ "bookId": "my-novel" }`. Routing reuses RouterConfig from
 * writing-contracts; it can be inline or omitted (then defaults from
 * defaultRouterConfig() apply).
 */

import { z } from "zod";
import { RouterConfigSchema, type RouterConfig } from "@muses/writing-contracts";

export const MusesPluginConfigSchema = z.object({
  /** Stable id for the book this workspace is writing. Required. */
  bookId: z.string().min(1),
  /** Working language for prompt selection. */
  language: z.enum(["zh", "en"]).default("zh"),
  /** Domain — only `webnovel` ships in P0/P1. */
  domain: z.enum(["webnovel", "shortfiction", "nonfiction"]).default("webnovel"),
  /** Default chapter length, used by Writer if no per-call override. */
  chapterWordCount: z.number().int().positive().default(3000),
  /** Multi-model routing. If omitted, a default config is used. */
  routing: RouterConfigSchema.optional(),
  /**
   * If true, log all events to `<directory>/.swarm/events.jsonl` in
   * addition to emitting on the EventBus. Useful while developing.
   */
  persistEventLog: z.boolean().default(false),
  /**
   * Subproject G: how many chapters to sample before freezing the style
   * baseline. Default 3 (matches StyleBaselineStore's own default). Lower
   * to 1 in smoke tests so chapter 2's composer can inject style spec +
   * anchors. Production books typically keep 3.
   */
  styleBaselineSize: z.number().int().positive().default(3),
});

export type MusesPluginConfig = z.infer<typeof MusesPluginConfigSchema>;

/** A neutral default that lets the plugin boot without external config. */
export function defaultRouterConfig(): RouterConfig {
  return {
    schemaVersion: 2,
    agents: {},
    defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
    allowStyleClassMixing: false,
  };
}
