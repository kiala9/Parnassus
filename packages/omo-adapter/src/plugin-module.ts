/**
 * Default OpenCode plugin export — the file OpenCode actually loads
 * when this package is named in `opencode.json`'s `plugin` array.
 *
 * The default export uses a deferred-error LLM provider: it doesn't
 * crash at server boot, but throws a clear message the first time a
 * tool call tries to invoke an LLM. Real installations should wrap
 * this package with their own entry that calls `createMusesPlugin()`
 * with a real provider (Anthropic / OpenAI / local etc.). P2 will
 * ship a builtin set of providers driven by env vars.
 */

import type { LLMClient } from "./llm-client.js";
import { createMusesPlugin } from "./plugin-factory.js";

const DEFERRED_ERROR =
  "Muses model provider is not configured. To use this plugin, wrap @muses/omo-adapter and call `createMusesPlugin({ llmProvider })` with your own provider client. See docs/configure-provider.md (P2 will ship default providers).";

const deferredProvider: LLMClient = {
  async chat() {
    throw new Error(DEFERRED_ERROR);
  },
};

const plugin = createMusesPlugin({ llmProvider: deferredProvider });

export default plugin.module;
