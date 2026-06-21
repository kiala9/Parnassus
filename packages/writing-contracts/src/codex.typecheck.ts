import type { CodexEntryInput } from "./codex.js";

const _a: CodexEntryInput = { kind: "character", name: "x", data: { role: "protagonist" } };
const _b: CodexEntryInput = {
  kind: "glossary",
  name: "y",
  data: { fields: {} },
  aliases: ["z"],
  status: "active",
};
// @ts-expect-error glossary data must match kind
const _c: CodexEntryInput = { kind: "glossary", name: "y", data: { role: "protagonist" } };
void _a; void _b; void _c;
