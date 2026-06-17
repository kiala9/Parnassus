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
  return {
    id: input.id,
    type: "chapter",
    version: 0,
    title: input.title,
    synopsis: {
      synopsisTemplate: "chapter-default",
      summary: input.staged?.goal ?? "",
      beats: makeBriefBeat(input.staged?.brief),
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

type ChapterTextRead = { exists: boolean; body: string | null };

// Existence and readability are separated on purpose: pre-Fix-A legacy
// migration treated stat().isFile() === true as the completion signal,
// so a chapter whose text.md exists but cannot be read at this moment
// (permission, lock, race) must still migrate as completed even though
// no derived wordCount is possible. The body=null branch encodes that.
async function readChapterText(chapterPath: string): Promise<ChapterTextRead> {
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
function countLegacyChapterWords(text: string): number {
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
