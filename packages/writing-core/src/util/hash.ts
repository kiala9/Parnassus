/**
 * Cheap stable hash for prompt payloads. Used to compute the
 * LlmCallEvent.promptHash so the trace UI can correlate calls with
 * matching prompts without leaking the prompt itself.
 */

import { createHash } from "node:crypto";

interface HashableMessage {
  readonly role: string;
  readonly content: string;
}

export function hashMessages(messages: ReadonlyArray<HashableMessage>): string {
  const h = createHash("sha256");
  for (const m of messages) {
    h.update(m.role);
    h.update("");
    h.update(m.content);
    h.update("");
  }
  return h.digest("hex").slice(0, 16);
}

export function hashString(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 16);
}
