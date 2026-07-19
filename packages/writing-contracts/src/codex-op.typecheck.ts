import type { CodexEntryInput } from "./codex.js";
import type { CodexOp } from "./codex-mutation.js";
import type { CodexEntryPatch } from "./codex-patch.js";

const _upsert: CodexOp = {
  type: "upsert",
  expectedVersion: null,
  entry: { kind: "character", name: "x", data: { role: "ally" } },
};
const _patch: CodexOp = {
  type: "patch",
  id: "id",
  expectedVersion: 1,
  patch: {
    kind: "hook",
    ops: [{ op: "set", field: "data.description", value: "d" }],
  },
};
const _archive: CodexOp = { type: "archive", id: "id", expectedVersion: 1 };
const _input: CodexEntryInput = { kind: "glossary", name: "g", data: { fields: {} } };
const _p: CodexEntryPatch = {
  kind: "character",
  ops: [{ op: "set", field: "name", value: "n" }],
};
void [_upsert, _patch, _archive, _input, _p];

// Negative type tests — invalid assignments must fail at compile time.
const _badRoleRaw = {
  kind: "character" as const,
  ops: [{ op: "set" as const, field: "data.role" as const, value: 42 as const }],
};
// @ts-expect-error data.role must be a CodexCharacterRole, not a number
const _badRole: CodexEntryPatch = _badRoleRaw;

const _badUpsertRaw = {
  type: "upsert" as const,
  expectedVersion: 1 as const,
  entry: { kind: "glossary" as const, name: "g", data: { fields: {} } },
};
// @ts-expect-error upsert is create-only — expectedVersion must be null
const _badUpsertVersion: CodexOp = _badUpsertRaw;

const _badPatchRaw = {
  type: "patch" as const,
  id: "id",
  expectedVersion: null as null,
  patch: {
    kind: "glossary" as const,
    ops: [{ op: "set" as const, field: "name" as const, value: "g" }],
  },
};
// @ts-expect-error patch requires expectedVersion: number (not null)
const _badPatchNullVersion: CodexOp = _badPatchRaw;

void [_badRole, _badUpsertVersion, _badPatchNullVersion];
