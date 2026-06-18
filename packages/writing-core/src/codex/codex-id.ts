import { createHash, randomUUID } from "node:crypto";
import type { CodexKind } from "@muses/writing-contracts";

/** Logical id, colon-delimited. Disk filename is sanitized by codexEntryFilename. */
export function makeCodexId(kind: CodexKind): string {
  return `codex:${kind}:${randomUUID()}`;
}

const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;

/** HR2: append a hash of the full id so sanitized collisions stay distinct. */
export function codexEntryFilename(id: string): string {
  const safe = id.replace(WIN_RESERVED, "-");
  const hash = createHash("sha1").update(id).digest("hex").slice(0, 8);
  return `${safe}-${hash}.json`;
}
