/**
 * @muses/omo-adapter
 *
 * OpenCode plugin adapter for Muses. Registers `muses_*` tools, wires
 * them to a per-bookId Pipeline instance backed by `@muses/writing-core`
 * and `@muses/writing-agents`, and uses OpenCode's `ctx.ask()` as the
 * human-in-loop approval gate (no custom UI needed).
 *
 * Default export is the OpenCode `PluginModule` — OpenCode loads it by
 * adding this package's name to its `plugin` array in opencode.json(c).
 *
 * The factory in `./plugin-factory` is also exported for tests that
 * want to drive the plugin with a mocked PluginContext.
 */

export const MUSES_OMO_ADAPTER_VERSION = "0.0.1";

export * from "./plugin-factory.js";
export * from "./config/schema.js";
export * from "./session/session-store.js";
export { default } from "./plugin-module.js";
