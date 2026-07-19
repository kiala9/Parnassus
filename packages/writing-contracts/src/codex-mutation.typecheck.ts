import type {
  CodexChangeProposal,
  CodexProposalFieldDelta,
} from "./codex-mutation.js";

const validDelta: CodexProposalFieldDelta = {
  field: "data.currentState",
  base: null,
  proposed: "awake",
  evidence: "chapter 2, paragraph 4",
};

const validProposal: CodexChangeProposal = {
  id: "proposal:1",
  bookId: "book:1",
  intents: [
    {
      action: "update",
      id: "codex:character:a",
      kind: "character",
      expectedVersion: 1,
      baseVersion: 1,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "data.currentState", value: "awake" }],
      },
      evidence: { note: "chapter evidence" },
      sourceChapter: 2,
    },
  ],
  status: "pending",
  fieldDeltas: [validDelta],
  createdAt: "2026-01-01T00:00:00.000Z",
};

// @ts-expect-error base and proposed are required; use null for absence.
const missingValues: CodexProposalFieldDelta = {
  field: "data.currentState",
  evidence: "chapter evidence",
};

const missingNestedValues: CodexChangeProposal = {
  ...validProposal,
  // @ts-expect-error nested proposal deltas preserve the same required contract.
  fieldDeltas: [{ field: "name", evidence: "chapter evidence" }],
};

void validProposal;
void missingValues;
void missingNestedValues;
