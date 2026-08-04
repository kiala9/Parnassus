/**
 * Prompt loader — resolves PromptRef → LoadedPrompt at runtime.
 *
 * Layout convention: `prompts/<language>/<agent>.md` with YAML frontmatter
 * declaring agent / version / language / domain. The loader cross-validates
 * the frontmatter against the requested PromptRef and throws on mismatch
 * (NoSilentFallback principle — never load a misaligned prompt quietly).
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import { z } from "zod";
import type { PromptRef } from "@muses/writing-contracts";

export const PromptFrontmatterSchema = z.object({
  agent: z.string(),
  version: z.string(),
  language: z.string(),
  domain: z.string(),
  summary: z.string().optional(),
  lineage: z.string().optional(),
});

export type PromptFrontmatter = z.infer<typeof PromptFrontmatterSchema>;

export interface LoadedPrompt {
  readonly ref: PromptRef;
  readonly systemPrompt: string;
  readonly frontmatter: PromptFrontmatter;
  readonly sourcePath: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Locate the package's `prompts/` directory whether we're running from
 * `src/` (dev / vitest) or `dist/` (built).
 */
function resolvePromptsRoot(overrideRoot?: string): string {
  if (overrideRoot) return overrideRoot;
  const candidates = [
    // running from src/ (vitest)
    path.resolve(__dirname, "..", "prompts"),
    // running from dist/ (built)
    path.resolve(__dirname, "..", "..", "prompts"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Muses prompts root not found. Searched: ${candidates.join(", ")}`,
  );
}

export interface LoadPromptOptions {
  /** Override the prompts root (useful for tests / packaging exotic layouts). */
  readonly promptsRoot?: string;
  /** When true, accept `version: "latest"` as wildcard (default true). */
  readonly allowLatest?: boolean;
  /**
   * Override the on-disk file basename (without `.md`). Used by auditor
   * sub-modules whose agent name is `auditor-<module>` but whose prompt
   * file lives at `audit-<module>.md` (Subproject F). When unset, the
   * file basename equals `ref.agent`.
   */
  readonly fileName?: string;
}

const FRAGMENT_PLACEHOLDER_PATTERN = /\{\{fragment:([a-z0-9][a-z0-9-]*)\}\}/g;
const ANY_FRAGMENT_LIKE_PATTERN = /\{\{\s*fragment\b/i;

type PromptEol = "\n" | "\r\n" | "\r";

function canonicalizeEol(content: string): string {
  return content.replace(/\r\n?|\n/g, "\n");
}

function detectPromptEol(content: string): PromptEol {
  const detected = content.match(/\r\n|\n|\r/)?.[0] as PromptEol | undefined;
  return detected ?? "\n";
}

function renderWithEol(content: string, eol: PromptEol): string {
  return eol === "\n" ? content : content.replace(/\n/g, eol);
}

function fragmentPath(
  root: string,
  language: string,
  fragmentName: string,
): string {
  return path.join(root, language, "fragments", `${fragmentName}.md`);
}

function expandPromptFragments(
  content: string,
  root: string,
  language: string,
  targetEol: PromptEol,
  activeFragments: readonly string[] = [],
): string {
  const expanded = content.replace(
    FRAGMENT_PLACEHOLDER_PATTERN,
    (_placeholder, fragmentName: string) => {
      if (activeFragments.includes(fragmentName)) {
        throw new Error(
          `Muses prompt fragment recursion detected: ${[
            ...activeFragments,
            fragmentName,
          ].join(" -> ")}`,
        );
      }
      const filepath = fragmentPath(root, language, fragmentName);
      if (!existsSync(filepath)) {
        throw new Error(
          `Muses prompt fragment not found: language=${language} fragment=${fragmentName}. Looked at: ${filepath}`,
        );
      }
      const canonicalFragment = canonicalizeEol(
        readFileSync(filepath, "utf-8"),
      ).trim();
      if (!canonicalFragment) {
        throw new Error(`Muses prompt fragment is empty at ${filepath}`);
      }
      const expandedFragment = expandPromptFragments(
        canonicalFragment,
        root,
        language,
        "\n",
        [...activeFragments, fragmentName],
      );
      return renderWithEol(expandedFragment, targetEol);
    },
  );
  if (ANY_FRAGMENT_LIKE_PATTERN.test(expanded)) {
    throw new Error("Muses prompt contains an invalid fragment placeholder");
  }
  return expanded;
}

/** Load the exact bytes inserted for one canonical prompt fragment. */
export function loadPromptFragment(
  language: PromptRef["language"],
  fragmentName: string,
  options: Pick<LoadPromptOptions, "promptsRoot"> = {},
): string {
  const root = resolvePromptsRoot(options.promptsRoot);
  const placeholder = `{{fragment:${fragmentName}}}`;
  return expandPromptFragments(placeholder, root, language, "\n");
}

export function loadPrompt(
  ref: PromptRef,
  options: LoadPromptOptions = {},
): LoadedPrompt {
  const root = resolvePromptsRoot(options.promptsRoot);
  const basename = options.fileName ?? ref.agent;
  const filepath = path.join(root, ref.language, `${basename}.md`);

  if (!existsSync(filepath)) {
    throw new Error(
      `Muses prompt not found: agent=${ref.agent} language=${ref.language}. Looked at: ${filepath}`,
    );
  }

  const raw = readFileSync(filepath, "utf-8");
  const parsed = matter(raw);
  const fmResult = PromptFrontmatterSchema.safeParse(parsed.data);
  if (!fmResult.success) {
    throw new Error(
      `Muses prompt frontmatter invalid at ${filepath}: ${fmResult.error.message}`,
    );
  }
  const fm = fmResult.data;

  if (fm.agent !== ref.agent) {
    throw new Error(
      `Muses prompt agent mismatch at ${filepath}: file says "${fm.agent}", ref asks "${ref.agent}"`,
    );
  }
  if (fm.language !== ref.language) {
    throw new Error(
      `Muses prompt language mismatch at ${filepath}: file says "${fm.language}", ref asks "${ref.language}"`,
    );
  }
  const allowLatest = options.allowLatest ?? true;
  if (!(allowLatest && ref.version === "latest") && fm.version !== ref.version) {
    throw new Error(
      `Muses prompt version mismatch at ${filepath}: file is ${fm.version}, ref requested ${ref.version}`,
    );
  }

  const parentContent = parsed.content.trim();
  const body = expandPromptFragments(
    parentContent,
    root,
    ref.language,
    detectPromptEol(parentContent),
  );
  if (!body) {
    throw new Error(`Muses prompt body is empty at ${filepath}`);
  }

  return {
    ref: { ...ref, version: fm.version },
    systemPrompt: body,
    frontmatter: fm,
    sourcePath: filepath,
  };
}
