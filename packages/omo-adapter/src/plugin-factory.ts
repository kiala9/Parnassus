/**
 * createMusesPlugin — the canonical factory.
 *
 * Returns a PluginModule that OpenCode can load. Callers (including
 * the default plugin-module.ts and the smoke test) supply the LLM
 * provider; the factory wires it through the SessionStore.
 *
 * Why the indirection: the OpenCode plugin runtime instantiates a
 * single plugin per project. But the LLM provider is a runtime
 * concern (env vars, API keys, model selection) that we don't want
 * baked into the package's default export. The factory lets a wrapper
 * package or the user's local config own that decision.
 */

import type { Hooks, Plugin, PluginModule } from "@opencode-ai/plugin";
import type { LLMClient } from "@muses/writing-core";
import { loadMusesConfig } from "./config/loader.js";
import type { MusesPluginConfig } from "./config/schema.js";
import { SessionStore } from "./session/session-store.js";
import { createMusesTools } from "./tools/muses-tools.js";
import { createToolExecuteBeforeHandler } from "./hooks/tool-execute-before.js";

export interface MusesPluginDeps {
  /** The LLM client agents will call through. */
  readonly llmProvider: LLMClient;
  /** Inline config overrides, applied last (highest precedence). */
  readonly configOverrides?: Partial<MusesPluginConfig>;
  /** Override $HOME (mostly for tests). */
  readonly home?: string;
}

export interface CreatedMusesPlugin {
  readonly module: PluginModule;
  /**
   * The SessionStore handle. Exposed for tests / advanced wrappers
   * that want to inspect or reset the session map directly. Most
   * users should ignore this.
   */
  readonly sessionStore: SessionStore;
}

export function createMusesPlugin(deps: MusesPluginDeps): CreatedMusesPlugin {
  const sessionStore = new SessionStore();

  const serverPlugin: Plugin = async (input, _options): Promise<Hooks> => {
    const overrides: Partial<MusesPluginConfig> = deps.configOverrides
      ? { ...deps.configOverrides }
      : {};
    const loaded = loadMusesConfig({
      directory: input.directory,
      ...(deps.home !== undefined ? { home: deps.home } : {}),
      overrides,
    });

    const tools = createMusesTools({
      sessionStore,
      llmProvider: deps.llmProvider,
      config: loaded.config,
      bookDir: input.directory,
      // SPIKE (task #26): pass the SDK client so the probe tool can call
      // session.create + session.prompt. Once SubagentClient abstraction
      // (J) lands, this becomes the implementation detail of OmoSubagentClient.
      opencodeClient: input.client,
    });

    const toolExecuteBefore = createToolExecuteBeforeHandler({
      sessionStore,
      config: loaded.config,
    });

    const hooks: Hooks = {
      tool: tools,
      "tool.execute.before": toolExecuteBefore,
    };
    return hooks;
  };

  const module: PluginModule = {
    id: "muses-omo-adapter",
    server: serverPlugin,
  };

  return { module, sessionStore };
}
