import type { OutlineDocument, OutlineNode } from "@muses/writing-contracts";

export interface ChapterProbeResult {
  candidate: number | undefined;
  confidence: "high" | "low" | "none";
  signals: {
    title?: number;
    ordinal?: number;
    neighborLo?: number;
    neighborHi?: number;
  };
  conflict: boolean;
}

const CN_DIGITS = new Map<string, number>([
  ["零", 0],
  ["〇", 0],
  ["一", 1],
  ["二", 2],
  ["两", 2],
  ["三", 3],
  ["四", 4],
  ["五", 5],
  ["六", 6],
  ["七", 7],
  ["八", 8],
  ["九", 9],
]);

function cnSectionToInt(input: string): number | undefined {
  if (!input) {
    return undefined;
  }

  let total = 0;
  let current = 0;
  for (const char of input) {
    if (char === "百") {
      total += (current || 1) * 100;
      current = 0;
      continue;
    }
    if (char === "十") {
      total += (current || 1) * 10;
      current = 0;
      continue;
    }
    const digit = CN_DIGITS.get(char);
    if (digit === undefined) {
      return undefined;
    }
    current = digit;
  }

  return total + current;
}

function parseChapterTitle(title: string): number | undefined {
  const match = title.trimStart().match(/^第\s*([0-9]+|[零〇一二两三四五六七八九十百]+)\s*章/u);
  if (!match) {
    return undefined;
  }

  const raw = match[1];
  if (raw === undefined) {
    return undefined;
  }
  if (/^[0-9]+$/.test(raw)) {
    const parsed = Number.parseInt(raw, 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
  }

  const parsed = cnSectionToInt(raw);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

function collectChapterNodes(doc: OutlineDocument): OutlineNode[] {
  const chapters: OutlineNode[] = [];
  const visit = (nodeId: string): void => {
    const node = doc.nodes[nodeId];
    if (!node) {
      return;
    }
    if (node.type === "chapter") {
      chapters.push(node);
    }
    for (const childId of node.children) {
      visit(childId);
    }
  };
  visit(doc.rootId);
  return chapters;
}

export function deriveChapterNumberProbe(doc: OutlineDocument, nodeId: string): ChapterProbeResult {
  const node = doc.nodes[nodeId];
  const chapters = collectChapterNodes(doc);
  const index = chapters.findIndex((candidate) => candidate.id === nodeId);
  const signals: ChapterProbeResult["signals"] = {};

  if (node?.type === "chapter") {
    const title = parseChapterTitle(node.title);
    if (title !== undefined) {
      signals.title = title;
    }
  }

  if (index >= 0) {
    signals.ordinal = index + 1;
    for (let i = index - 1; i >= 0; i -= 1) {
      const candidate = chapters[i];
      if (!candidate) {
        continue;
      }
      const pipelineChapter = candidate.pipelineChapter;
      if (pipelineChapter !== undefined) {
        signals.neighborLo = pipelineChapter;
        break;
      }
    }
    for (let i = index + 1; i < chapters.length; i += 1) {
      const candidate = chapters[i];
      if (!candidate) {
        continue;
      }
      const pipelineChapter = candidate.pipelineChapter;
      if (pipelineChapter !== undefined) {
        signals.neighborHi = pipelineChapter;
        break;
      }
    }
  }

  if (!node || node.type !== "chapter") {
    return { candidate: undefined, confidence: "none", signals, conflict: false };
  }

  const title = signals.title;
  if (title !== undefined) {
    const occupiedByOther = chapters.some((candidate) =>
      candidate.id !== nodeId && candidate.pipelineChapter === title);
    const violatesLower = signals.neighborLo !== undefined && title <= signals.neighborLo;
    const violatesUpper = signals.neighborHi !== undefined && title >= signals.neighborHi;

    if (occupiedByOther || violatesLower || violatesUpper) {
      return { candidate: undefined, confidence: "none", signals, conflict: true };
    }

    return { candidate: title, confidence: "high", signals, conflict: false };
  }

  if (
    signals.neighborLo !== undefined
    && signals.neighborHi !== undefined
    && signals.neighborHi - signals.neighborLo === 2
  ) {
    return {
      candidate: signals.neighborLo + 1,
      confidence: "low",
      signals,
      conflict: false,
    };
  }

  return { candidate: undefined, confidence: "none", signals, conflict: false };
}
