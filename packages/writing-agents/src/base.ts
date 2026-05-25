/**
 * BaseAgent — shared scaffolding for the 6 LLM-calling agents.
 *
 * Concrete agents implement:
 *   - buildUserMessage(input): how to phrase the user prompt
 *   - parseResponse(raw, input, ctx): how to turn the LLM response into
 *     a typed output
 *
 * Everything else (prompt loading, LLM dispatch, error path) lives here.
 * The Composer agent does not use this base — it has no LLM call.
 */

import {
  type Domain,
  type Language,
  type AgentName,
} from "@muses/writing-contracts";
import { loadPrompt, type LoadedPrompt } from "@muses/writing-prompts";
import type {
  AgentContext,
  AgentHandler,
} from "@muses/writing-core";

export interface BaseAgentOptions {
  /** Specific prompt version, or "latest" (default). */
  readonly promptVersion?: string;
  /** Language of the prompt to load (default "zh"). */
  readonly language?: Language;
  /** Domain segment for the prompt registry (default "webnovel"). */
  readonly domain?: Domain;
}

export abstract class BaseAgent<TIn, TOut>
  implements AgentHandler<TIn, TOut>
{
  abstract readonly name: AgentName;
  protected readonly promptVersion: string;
  protected readonly language: Language;
  protected readonly domain: Domain;

  constructor(options: BaseAgentOptions = {}) {
    this.promptVersion = options.promptVersion ?? "latest";
    this.language = options.language ?? "zh";
    this.domain = options.domain ?? "webnovel";
  }

  protected abstract buildUserMessage(input: TIn, ctx: AgentContext): string;

  protected abstract parseResponse(
    raw: string,
    input: TIn,
    ctx: AgentContext,
  ): TOut;

  async invoke(input: TIn, ctx: AgentContext): Promise<TOut> {
    const prompt = this.loadOwnPrompt();
    const userMessage = this.buildUserMessage(input, ctx);
    // Subproject J: route through ctx.subagent.spawn instead of the raw
    // InstrumentedLLMClient. The Standalone impl wrapping the underlying
    // client is what Pipeline wires in by default — events still emit
    // identically, just with a `childSessionId` field attached so the
    // future cost UI can group every retry of one logical session.
    const result = await ctx.subagent.spawn({
      agent: this.name,
      stage: ctx.stage,
      bookId: ctx.bookId,
      ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
      systemMessage: prompt.systemPrompt,
      userMessage,
      route: ctx.route,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    return this.parseResponse(result.content, input, ctx);
  }

  protected loadOwnPrompt(): LoadedPrompt {
    return loadPrompt({
      agent: this.name,
      version: this.promptVersion,
      language: this.language,
      domain: this.domain,
    });
  }
}

// ---------------------------------------------------------------------------
// Shared parsing helpers used by multiple agents.
// ---------------------------------------------------------------------------

/**
 * Extract a `=== TAG ===` block from an LLM response. Returns the content
 * between the opening tag and either the next `=== ANOTHER_TAG ===` or the
 * end of input.
 */
export function extractSection(raw: string, tag: string): string {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `===\\s*${escaped}\\s*===\\s*\\n?([\\s\\S]*?)(?=\\n===\\s*[A-Z0-9_ :]+\\s*===|$)`,
    "i",
  );
  const match = raw.match(pattern);
  return match?.[1]?.trim() ?? "";
}

/**
 * Extract the JSON object embedded in an LLM response. Handles
 * - raw JSON
 * - ```json fenced
 * - text with a single JSON object embedded
 */
export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();

  // 1. ```json fenced
  const fenced = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  if (fenced && fenced[1]) {
    return JSON.parse(fenced[1].trim());
  }

  // 2. Pure JSON
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed);
  }

  // 3. Find balanced first object
  const start = trimmed.indexOf("{");
  if (start < 0) {
    throw new Error("extractJsonObject: no JSON object found in input");
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < trimmed.length; i++) {
    const c = trimmed[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (c === "\\") {
        escaped = true;
        continue;
      }
      if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      continue;
    }
    if (c === "{") depth++;
    if (c === "}") {
      depth--;
      if (depth === 0) {
        return JSON.parse(trimmed.slice(start, i + 1));
      }
    }
  }
  throw new Error("extractJsonObject: unbalanced JSON object");
}

/**
 * Parse YAML frontmatter + markdown body. Lightweight (does not handle
 * complex YAML — just key:value at top level and `array: [a, b]` or
 * `- item` bullets). Matches what our planner prompt produces.
 */
export function extractFrontmatterAndBody(raw: string): {
  frontmatter: Record<string, unknown>;
  body: string;
} {
  const trimmed = raw.trim();
  const match = trimmed.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: trimmed };
  }
  const fmRaw = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const fm: Record<string, unknown> = {};
  for (const line of fmRaw.split("\n")) {
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1] ?? "";
    const valueRaw = (kv[2] ?? "").trim();
    if (valueRaw === "") {
      // Possibly a list-typed key with `- item` lines following.
      fm[key] = [];
      continue;
    }
    if (valueRaw === "true") fm[key] = true;
    else if (valueRaw === "false") fm[key] = false;
    else if (/^-?\d+$/.test(valueRaw)) fm[key] = Number(valueRaw);
    else if (valueRaw.startsWith("[") && valueRaw.endsWith("]")) {
      fm[key] = valueRaw
        .slice(1, -1)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      fm[key] = valueRaw.replace(/^"(.*)"$/, "$1");
    }
  }
  // Post-process bullet lists (rough, only handles top-level list keys)
  const lines = fmRaw.split("\n");
  let currentListKey: string | null = null;
  for (const line of lines) {
    const listStart = line.match(/^([A-Za-z_][\w-]*)\s*:\s*$/);
    if (listStart) {
      currentListKey = listStart[1] ?? null;
      continue;
    }
    const bullet = line.match(/^\s+-\s+(.+)$/);
    if (bullet && currentListKey) {
      const arr = (fm[currentListKey] as unknown[]) ?? [];
      arr.push((bullet[1] ?? "").trim());
      fm[currentListKey] = arr;
    } else if (!bullet) {
      currentListKey = null;
    }
  }
  return { frontmatter: fm, body };
}
