// Compile-only. Asserts the re-derived types satisfy the shapes the store/route expect.
import type { CodexEntryInput, CodexEntryPatch, CodexOp } from "./codex.js";

const _upsert: CodexOp = {
  type: "upsert",
  entry: { kind: "character", name: "x", data: { role: "ally" } },
};
const _patch: CodexOp = {
  type: "patch",
  id: "id",
  patch: {
    kind: "hook",
    data: { description: "d", type: "mystery", startChapter: 1 },
  },
};
const _archive: CodexOp = { type: "archive", id: "id" };
const _input: CodexEntryInput = { kind: "glossary", name: "g", data: { fields: {} } };
const _p: CodexEntryPatch = { kind: "character", base: { name: "n" } };
void [_upsert, _patch, _archive, _input, _p];
