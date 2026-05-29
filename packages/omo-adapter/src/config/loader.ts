/**
 * loadMusesConfig — find and parse `.opencode/muses.jsonc` (or .json)
 * by walking from the project directory up to $HOME, then merge a
 * user-level config from `~/.config/opencode/muses.json(c)`. Walks
 * mirror OmO's ancestor-merge precedence (nearest wins).
 *
 * NoSilentFallback: if a config file exists but fails to parse,
 * throw with the file path. Never quietly fall back to defaults
 * after seeing a malformed file.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parse as parseJsonc } from "jsonc-parser";
import { migrateRouterConfig } from "@muses/writing-core";
import {
  MusesPluginConfigSchema,
  type MusesPluginConfig,
  defaultRouterConfig,
} from "./schema.js";

const PROJECT_CONFIG_DIR = ".opencode";
const CONFIG_BASENAMES = ["muses.jsonc", "muses.json"] as const;

export interface LoadedMusesConfig {
  readonly config: MusesPluginConfig;
  readonly sources: ReadonlyArray<string>;
}

export interface LoadMusesConfigOptions {
  /** Directory to start searching from (typically PluginInput.directory). */
  readonly directory: string;
  /** Override $HOME (mostly for tests). */
  readonly home?: string;
  /** Inline overrides applied last (e.g. PluginOptions from opencode.json). */
  readonly overrides?: Partial<MusesPluginConfig>;
}

export function loadMusesConfig(
  options: LoadMusesConfigOptions,
): LoadedMusesConfig {
  const sources: string[] = [];
  const home = options.home ?? homedir();

  // User config (lowest precedence): ~/.config/opencode/muses.json(c)
  const userConfigDir = path.join(home, ".config", "opencode");
  let merged: Partial<MusesPluginConfig> = {};
  const userPath = findConfigInDir(userConfigDir);
  if (userPath) {
    merged = { ...merged, ...readConfig(userPath) };
    sources.push(userPath);
  }

  // Project ancestors: walk from `directory` up to $HOME inclusive,
  // OR up to the filesystem root if `directory` is outside $HOME.
  // Closer wins → reverse order so nearest applies last.
  const ancestors = collectAncestors(options.directory, home);
  for (const ancestor of ancestors.slice().reverse()) {
    const dir = path.join(ancestor, PROJECT_CONFIG_DIR);
    const found = findConfigInDir(dir);
    if (found) {
      merged = { ...merged, ...readConfig(found) };
      sources.push(found);
    }
  }

  // Inline overrides win
  if (options.overrides) {
    merged = { ...merged, ...options.overrides };
  }

  // Routing default if still missing
  if (merged.routing === undefined) {
    merged = { ...merged, routing: defaultRouterConfig() };
  } else {
    try {
      merged = { ...merged, routing: migrateRouterConfig(merged.routing).config };
    } catch (error) {
      throw new Error(
        `Muses plugin config routing is invalid (sources: ${sources.join(", ") || "(none — using inline only)"}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  const parsed = MusesPluginConfigSchema.safeParse(merged);
  if (!parsed.success) {
    throw new Error(
      `Muses plugin config is invalid (sources: ${sources.join(", ") || "(none — using inline only)"}): ${parsed.error.message}`,
    );
  }

  return { config: parsed.data, sources };
}

// ---------------------------------------------------------------------------

function readConfig(filepath: string): Record<string, unknown> {
  const raw = readFileSync(filepath, "utf-8");
  const errors: unknown[] = [];
  // jsonc-parser.parse signature accepts an errors array as 2nd param
  const result = parseJsonc(raw, errors as Parameters<typeof parseJsonc>[1]);
  if (Array.isArray(errors) && errors.length > 0) {
    throw new Error(
      `Muses plugin config file failed to parse: ${filepath} (${errors.length} JSONC errors)`,
    );
  }
  if (typeof result !== "object" || result === null) {
    throw new Error(`Muses plugin config file did not produce an object: ${filepath}`);
  }
  return result as Record<string, unknown>;
}

function findConfigInDir(dir: string): string | undefined {
  for (const basename of CONFIG_BASENAMES) {
    const candidate = path.join(dir, basename);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function collectAncestors(start: string, home: string): string[] {
  const out: string[] = [];
  let current = path.resolve(start);
  const homeResolved = path.resolve(home);
  const stop = isInsideOrEqual(current, homeResolved) ? homeResolved : path.parse(current).root;

  while (true) {
    out.push(current);
    if (current === stop) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return out;
}

function isInsideOrEqual(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
