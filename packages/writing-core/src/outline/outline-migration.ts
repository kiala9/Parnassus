import { randomUUID } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { OutlineDocumentSchema } from "@muses/writing-contracts";
import type {
  Beat,
  OutlineDocument,
  OutlineNode,
  OutlineNodePlan,
  SynopsisTemplate,
  StagedOutline,
  UsedContext,
} from "@muses/writing-contracts";

import { BUILTIN_TEMPLATES } from "./outline-defaults.js";
import type { OutlineNodePlanInput } from "./outline-manager.js";

export interface PlannerOutputLike {
  readonly frontmatter: {
    readonly chapter: number;
    readonly goal: string;
    readonly isGoldenOpening?: boolean;
    readonly chapterTag?: string;
    readonly threadRefs?: ReadonlyArray<string>;
    readonly wordBudget?: number;
  };
  readonly body: string;
  readonly rawResponse: string;
}

type LegacyChapterMetadata = {
  title?: string;
  wordCount?: number;
};

type LegacyChapterEntry = {
  chapter: number;
  dirName: string;
  absPath: string;
  metadata: LegacyChapterMetadata;
  hasText: boolean;
};

type DirectoryEntry = {
  name: string;
  isDirectory(): boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneBuiltinTemplates(): Record<string, SynopsisTemplate> {
  return Object.fromEntries(
    Object.entries(BUILTIN_TEMPLATES).map(([id, template]) => [
      id,
      {
        ...template,
        requiredBeats: [...template.requiredBeats],
        optionalBeats: [...template.optionalBeats],
      },
    ]),
  );
}

function outlineTimestamp(staged?: StagedOutline): string {
  return staged?.stagedAt ?? new Date().toISOString();
}

function makeUsedContext(staged: StagedOutline): UsedContext {
  return {
    bibleSections: [],
    codexEntryIds: [],
    neighborNodes: [],
    chapterSummaries: [],
    ...(staged.stagedAtChapter !== undefined ? { createdAtChapter: staged.stagedAtChapter } : {}),
  };
}

const CN_DIGIT_TO_NUM: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  "〇": 0,
  零: 0,
};

// Conservative Chinese numeral parser scoped to chapter numbers 1-99.
// 百/千/万 deliberately NOT supported: at >100 the ambiguity around
// 一百零一 vs 一百一十 etc. opens up parser drift the spec doesn't ask
// for. Web-novel chapters that reach those scales are virtually always
// written with Arabic digits already.
//
// Known limitation: a brief whose ONLY chapter markers use unparseable
// numerals (Chinese ≥100, e.g. 第一百章) falls through the
// no-markers branch in extractBriefForChapter and returns the full
// brief verbatim — which would then map identically to every chapter
// asked for it. Mixing any parseable marker with the unparseable ones
// avoids the leak (the parseable marker becomes the only registered
// scope). If this becomes a real failure mode, extend to 百/千 here.
function parseChineseChapterNumber(s: string): number | null {
  if (s.length === 1) {
    if (s === "十") return 10;
    const d = CN_DIGIT_TO_NUM[s];
    return d !== undefined && d > 0 ? d : null;
  }
  if (s.length === 2) {
    const c0 = s.charAt(0);
    const c1 = s.charAt(1);
    if (c0 === "十") {
      const ones = CN_DIGIT_TO_NUM[c1];
      return ones !== undefined && ones > 0 ? 10 + ones : null;
    }
    if (c1 === "十") {
      // Accept the formal/positional form 一十 (= 10) alongside 二十–九十.
      // 〇/零 still drop to null because their CN_DIGIT value is 0.
      const tens = CN_DIGIT_TO_NUM[c0];
      return tens !== undefined && tens > 0 ? tens * 10 : null;
    }
  }
  if (s.length === 3 && s.charAt(1) === "十") {
    const tens = CN_DIGIT_TO_NUM[s.charAt(0)];
    const ones = CN_DIGIT_TO_NUM[s.charAt(2)];
    if (tens !== undefined && tens > 0 && ones !== undefined && ones > 0) {
      return tens * 10 + ones;
    }
  }
  return null;
}

function parseChapterNumber(raw: string): number | null {
  // Normalize fullwidth Arabic digits (U+FF10–U+FF19) to ASCII first.
  const arabic = raw.replace(/[０-９]/gu, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0xff10 + 0x30),
  );
  if (/^\d+$/.test(arabic)) {
    const n = Number.parseInt(arabic, 10);
    return n > 0 ? n : null;
  }
  return parseChineseChapterNumber(raw);
}

// Scope a possibly multi-chapter staged.brief to a single chapter's
// section. Recognizes 第N章-style markers at the start of any line,
// tolerating optional markdown heading prefixes (#…), bracket wrappers
// (【】 / []), inline whitespace (including fullwidth U+3000), and a
// trailing title tail on the same line. Numbering accepts ASCII digits,
// fullwidth Arabic digits, and simple Chinese numerals 1-99 (see
// parseChineseChapterNumber for scope limits).
//
// Policy:
//   - No markers in the brief → return the full brief verbatim
//     (preserves the pre-Fix-B behavior of emitting one beat per legacy
//     staged outline).
//   - Markers exist, requested chapter has at least one non-empty
//     section → return those sections' bodies, trimmed, in encounter
//     order, joined by a blank line. The marker line itself is dropped
//     so post-marker title text never bleeds into the beat.
//   - Markers exist, requested chapter absent (or all its sections are
//     whitespace) → return undefined so the caller emits no beat. This
//     is the load-bearing contract: chapter N must never receive
//     another chapter's brief masquerading as its own outline.
//
// The OutlineNodePlan record itself keeps the unmodified legacy brief
// elsewhere (convertStagedOutlineToPlan reads staged.brief directly).
export function extractBriefForChapter(brief: string, chapter: number): string | undefined {
  const markerRe =
    /^[ \t　]*(?:#{1,6}[ \t　]+)?[【\[]?[ \t　]*第[ \t　]*([0-9０-９一二三四五六七八九十〇零]+)[ \t　]*章[】\]]?[^\n]*$/gmu;

  type Marker = { chapter: number; headingStart: number; headingEnd: number };
  const markers: Marker[] = [];
  let m: RegExpExecArray | null;
  while ((m = markerRe.exec(brief)) !== null) {
    const captured = m[1];
    if (captured === undefined) continue;
    const ch = parseChapterNumber(captured);
    if (ch !== null) {
      markers.push({
        chapter: ch,
        headingStart: m.index,
        headingEnd: m.index + m[0].length,
      });
    }
  }

  if (markers.length === 0) {
    return brief;
  }

  const sections: string[] = [];
  for (const [i, marker] of markers.entries()) {
    if (marker.chapter !== chapter) continue;
    const bodyStart = marker.headingEnd;
    const next = markers[i + 1];
    const bodyEnd = next !== undefined ? next.headingStart : brief.length;
    const section = brief.slice(bodyStart, bodyEnd).trim();
    if (section.length > 0) {
      sections.push(section);
    }
  }

  if (sections.length === 0) {
    return undefined;
  }
  return sections.join("\n\n");
}

function makeBriefBeat(brief: string | undefined): Beat[] {
  if (brief === undefined || brief.trim().length === 0) {
    return [];
  }

  return [
    {
      id: randomUUID(),
      kind: "premise",
      label: "Legacy brief",
      text: brief,
      codexLinkIds: [],
      requiredForPlan: true,
      provenance: { source: "human" },
    },
  ];
}

function makeBookNode(id: string, title: string, volumeId: string, now: string): OutlineNode {
  return {
    id,
    type: "book",
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: "volume-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [volumeId],
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function makeVolumeNode(id: string, chapterNodeIds: string[], now: string): OutlineNode {
  return {
    id,
    type: "volume",
    version: 0,
    title: "第一卷",
    synopsis: {
      synopsisTemplate: "volume-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: chapterNodeIds,
    wordCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function makeChapterNode(input: {
  id: string;
  chapter: number;
  title: string;
  wordCount: number;
  hasText: boolean;
  staged?: StagedOutline;
  activePlanId?: string;
  createdAt: string;
  updatedAt: string;
}): OutlineNode {
  // Scope a possibly multi-chapter staged.brief down to this chapter's
  // section before turning it into a synopsis beat. The OutlineNodePlan
  // record continues to receive the full unmodified brief via
  // convertStagedOutlineToPlan, so nothing of the legacy provenance is
  // lost — only the visible chapter beat is narrowed.
  const scopedBrief =
    input.staged?.brief !== undefined
      ? extractBriefForChapter(input.staged.brief, input.chapter)
      : undefined;
  return {
    id: input.id,
    type: "chapter",
    version: 0,
    title: input.title,
    synopsis: {
      synopsisTemplate: "chapter-default",
      summary: input.staged?.goal ?? "",
      beats: makeBriefBeat(scopedBrief),
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "certified",
    },
    contentStatus: input.hasText ? "completed" : "planned",
    provenance: { source: "human" },
    children: [],
    pipelineChapter: input.chapter,
    wordCount: input.hasText ? input.wordCount : 0,
    ...(input.activePlanId ? { activePlanId: input.activePlanId } : {}),
    ...(input.staged?.chapterTag ? { label: input.staged.chapterTag } : {}),
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };
}

async function readLegacyChapterMetadata(chapterPath: string): Promise<LegacyChapterMetadata> {
  try {
    const raw = await readFile(join(chapterPath, "meta.json"), "utf-8");
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return {};
    }

    const title = typeof parsed.title === "string" ? parsed.title.trim() : "";
    const wordCount = parsed.wordCount;
    return {
      ...(title.length > 0 ? { title } : {}),
      ...(typeof wordCount === "number" && Number.isInteger(wordCount) && wordCount >= 0
        ? { wordCount }
        : {}),
    };
  } catch {
    return {};
  }
}

export type ChapterTextRead = { exists: boolean; body: string | null };

// Existence and readability are separated on purpose: pre-Fix-A legacy
// migration treated stat().isFile() === true as the completion signal,
// so a chapter whose text.md exists but cannot be read at this moment
// (permission, lock, race) must still migrate as completed even though
// no derived wordCount is possible. The body=null branch encodes that.
export async function readChapterText(chapterPath: string): Promise<ChapterTextRead> {
  const textPath = join(chapterPath, "text.md");
  let info;
  try {
    info = await stat(textPath);
  } catch {
    return { exists: false, body: null };
  }
  if (!info.isFile()) {
    return { exists: false, body: null };
  }
  try {
    return { exists: true, body: await readFile(textPath, "utf-8") };
  } catch {
    return { exists: true, body: null };
  }
}

// Legacy chapters predate the typed wordCount field, so meta.json may
// omit it entirely or carry a corrupt value (negative, string, float).
// When that happens and text.md is present, derive the count from the
// prose body: iterate by Unicode code point, drop whitespace +
// punctuation + symbols + format/control chars, count what remains.
// CJK ideographs, Latin letters, and digits all count once each.
// \p{Cf} / \p{Cc} are added beyond the spec's literal "whitespace and
// punctuation/symbols" because they're invisible by definition — a BOM,
// ZWJ in an emoji sequence, or stray control byte should not inflate a
// human-facing word count.
export function countLegacyChapterWords(text: string): number {
  const skip = /[\s\p{P}\p{S}\p{Cf}\p{Cc}]/u;
  let count = 0;
  for (const ch of text) {
    if (!skip.test(ch)) count++;
  }
  return count;
}

async function readLegacyChapters(bookRoot: string): Promise<LegacyChapterEntry[]> {
  const chaptersDir = join(bookRoot, ".swarm", "chapters");
  let entries: DirectoryEntry[];
  try {
    entries = await readdir(chaptersDir, { withFileTypes: true });
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      return [];
    }

    throw error;
  }

  const chapterEntries: LegacyChapterEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) {
      continue;
    }

    const chapter = Number.parseInt(entry.name, 10);
    if (!Number.isInteger(chapter) || chapter <= 0) {
      continue;
    }

    const absPath = join(chaptersDir, entry.name);
    const metadata = await readLegacyChapterMetadata(absPath);
    const text = await readChapterText(absPath);
    const hasText = text.exists;
    // Authoritative source: a valid meta.json wordCount. If meta lacks
    // one (legacy/corrupt shape) and text.md was actually read, derive
    // the count from the prose body. If the file exists but couldn't
    // be read, hasText stays true (legacy completion signal) and the
    // downstream node builder falls back to wordCount 0 because
    // metadata.wordCount is undefined and no derivation is possible.
    const derivedWordCount =
      text.body !== null ? countLegacyChapterWords(text.body) : undefined;
    const effectiveWordCount = metadata.wordCount ?? derivedWordCount;
    chapterEntries.push({
      chapter,
      dirName: entry.name,
      absPath,
      metadata: {
        ...metadata,
        ...(effectiveWordCount !== undefined ? { wordCount: effectiveWordCount } : {}),
      },
      hasText,
    });
  }

  return chapterEntries.sort((left, right) => left.chapter - right.chapter);
}

export function convertStagedOutlineToPlan(
  staged: StagedOutline,
  nodeId: string,
): Omit<OutlineNodePlan, "id"> {
  const timestamp = outlineTimestamp(staged);
  return {
    nodeId,
    memo: staged.memo,
    goal: staged.goal,
    threadRefs: [...staged.threadRefs],
    ...(staged.brief !== undefined ? { brief: staged.brief } : {}),
    status: staged.status === "consumed" ? "consumed" : "approved",
    derivedFromNodeVersion: 0,
    resolvedCodexSnapshot: {},
    usedContext: makeUsedContext(staged),
    source: "legacy-staged-outline",
    legacyStatus: staged.status,
    isGoldenOpening: staged.isGoldenOpening,
    ...(staged.chapterTag !== undefined ? { chapterTag: staged.chapterTag } : {}),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function convertPlannerOutputToPlan(
  out: PlannerOutputLike,
  nodeId: string,
  nodeVersion: number,
  opts: { brief?: string; createdAtChapter?: number } = {},
): OutlineNodePlanInput {
  const frontmatter = out.frontmatter;
  return {
    nodeId,
    memo: out.body,
    goal: frontmatter.goal,
    threadRefs: [...(frontmatter.threadRefs ?? [])],
    status: "approved",
    source: "planner",
    derivedFromNodeVersion: nodeVersion,
    resolvedCodexSnapshot: {},
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
      ...(opts.createdAtChapter !== undefined ? { createdAtChapter: opts.createdAtChapter } : {}),
    },
    ...(frontmatter.isGoldenOpening !== undefined ? { isGoldenOpening: frontmatter.isGoldenOpening } : {}),
    ...(frontmatter.chapterTag !== undefined ? { chapterTag: frontmatter.chapterTag } : {}),
    ...(frontmatter.wordBudget !== undefined ? { wordBudget: frontmatter.wordBudget } : {}),
    ...(opts.brief !== undefined ? { brief: opts.brief } : {}),
  };
}

export async function migrateFromLegacy(
  bookRoot: string,
  bookId: string,
  bookTitle: string,
  stagedOutlines: readonly StagedOutline[],
): Promise<OutlineDocument> {
  const now = new Date().toISOString();
  const rootId = randomUUID();
  const volumeId = randomUUID();
  const nodes: Record<string, OutlineNode> = {};
  const plans: Record<string, OutlineNodePlan> = {};
  const chapterNodeIds: string[] = [];
  const stagedByChapter = new Map(stagedOutlines.map((staged) => [staged.chapter, staged]));

  const legacyChapters = await readLegacyChapters(bookRoot);
  for (const legacyChapter of legacyChapters) {
    const nodeId = randomUUID();
    const staged = stagedByChapter.get(legacyChapter.chapter);
    const planId = staged ? randomUUID() : undefined;
    const timestamp = outlineTimestamp(staged);

    if (staged && planId) {
      plans[planId] = {
        id: planId,
        ...convertStagedOutlineToPlan(staged, nodeId),
      };
    }

    nodes[nodeId] = makeChapterNode({
      id: nodeId,
      chapter: legacyChapter.chapter,
      title: legacyChapter.metadata.title ?? `Chapter ${legacyChapter.chapter}`,
      wordCount: legacyChapter.metadata.wordCount ?? 0,
      hasText: legacyChapter.hasText,
      ...(staged ? { staged } : {}),
      ...(planId ? { activePlanId: planId } : {}),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    chapterNodeIds.push(nodeId);
  }

  const migratedChapters = new Set(legacyChapters.map((chapter) => chapter.chapter));
  const stagedOnlyOutlines = stagedOutlines
    .filter((staged) => !migratedChapters.has(staged.chapter))
    .sort((left, right) => left.chapter - right.chapter);

  for (const staged of stagedOnlyOutlines) {
    const nodeId = randomUUID();
    const planId = randomUUID();
    const timestamp = outlineTimestamp(staged);
    plans[planId] = {
      id: planId,
      ...convertStagedOutlineToPlan(staged, nodeId),
    };
    nodes[nodeId] = makeChapterNode({
      id: nodeId,
      chapter: staged.chapter,
      title: `Chapter ${staged.chapter}`,
      wordCount: 0,
      hasText: false,
      staged,
      activePlanId: planId,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    chapterNodeIds.push(nodeId);
  }

  chapterNodeIds.sort(
    (leftId, rightId) =>
      (nodes[leftId]?.pipelineChapter ?? 0) - (nodes[rightId]?.pipelineChapter ?? 0),
  );

  nodes[volumeId] = makeVolumeNode(volumeId, chapterNodeIds, now);
  nodes[rootId] = makeBookNode(rootId, bookTitle, volumeId, now);

  return OutlineDocumentSchema.parse({
    schemaVersion: 1,
    bookId,
    version: 0,
    rootId,
    nodes,
    plans,
    certifications: {},
    proposals: {},
    codexLinks: {},
    synopsisTemplates: cloneBuiltinTemplates(),
    createdAt: now,
    updatedAt: now,
  });
}
