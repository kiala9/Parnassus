import { randomUUID } from "node:crypto";

import type { OutlineDocument, SynopsisTemplate } from "@muses/writing-contracts";

export const BUILTIN_TEMPLATES: Record<string, SynopsisTemplate> = {
  "chapter-default": {
    id: "chapter-default",
    label: "章节（默认）",
    nodeType: "chapter",
    requiredBeats: ["premise", "conflict", "turn", "payoff"],
    optionalBeats: ["hook", "reveal"],
  },
  "volume-default": {
    id: "volume-default",
    label: "卷（默认）",
    nodeType: "volume",
    requiredBeats: ["premise", "escalation"],
    optionalBeats: ["climax", "payoff"],
  },
  "scene-default": {
    id: "scene-default",
    label: "场景（默认）",
    nodeType: "scene",
    requiredBeats: ["conflict"],
    optionalBeats: ["turn"],
  },
};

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

export function createEmptyOutlineDocument(bookId: string, bookTitle: string): OutlineDocument {
  const now = new Date().toISOString();
  const rootId = randomUUID();

  return {
    schemaVersion: 1,
    bookId,
    version: 0,
    rootId,
    nodes: {
      [rootId]: {
        id: rootId,
        type: "book",
        version: 0,
        title: bookTitle,
        synopsis: {
          synopsisTemplate: "volume-default",
          summary: "",
          beats: [],
          constraints: { mustInclude: [], mustAvoid: [] },
          reviewState: "human_draft",
        },
        contentStatus: "planned",
        provenance: { source: "human" },
        children: [],
        wordCount: 0,
        createdAt: now,
        updatedAt: now,
      },
    },
    plans: {},
    certifications: {},
    proposals: {},
    transactionJournals: {},
    proposalImpacts: {},
    codexLinks: {},
    synopsisTemplates: cloneBuiltinTemplates(),
    createdAt: now,
    updatedAt: now,
  };
}
