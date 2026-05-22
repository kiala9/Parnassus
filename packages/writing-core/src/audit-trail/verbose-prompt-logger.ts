/**
 * VerbosePromptLogger — write the FULL prompt + response per LLM call to
 * `<rootDir>/.swarm/chapters/<NNNN>/llm-prompts/<eventId>.json` (or
 * `<rootDir>/.swarm/llm-prompts-pre-chapter/<eventId>.json` for non-chapter
 * calls like Architect / book bible setup).
 *
 * Why it exists (Subproject H §1): the EventBus `LlmCallEvent` intentionally
 * carries only a `promptHash` to keep the trace size bounded. But the user's
 * audit promise is "I can always go back and see exactly what we sent and
 * what came back" — without the raw content, that promise is hollow. This
 * module is the place that materialises the promise on disk.
 *
 * Subscribes to InstrumentedClient's verbose hook (set via the
 * `verboseCallHandler` constructor option). The hook fires AFTER the
 * `llm.call` event has been emitted, so the redacted event and the
 * verbose record share the same eventId — that's the linking key.
 *
 * Failure policy: write errors throw. The caller (InstrumentedClient's
 * verbose-hook wrapper) catches and emits a `degradation` event rather
 * than letting the disk failure poison the LLM call's return value.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { LlmCallEvent } from "@muses/writing-contracts";

export interface VerbosePromptMessage {
  readonly role: string;
  readonly content: string;
}

export interface VerbosePromptRecord {
  readonly event: LlmCallEvent;
  readonly messages: ReadonlyArray<VerbosePromptMessage>;
  readonly response: string;
}

export interface VerbosePromptLoggerOptions {
  readonly rootDir: string;
  /** Default true. Set false to disable verbose logging at construction. */
  readonly enabled?: boolean;
}

export class VerbosePromptLogger {
  private readonly rootDir: string;
  private readonly enabled: boolean;

  constructor(opts: VerbosePromptLoggerOptions) {
    this.rootDir = opts.rootDir;
    this.enabled = opts.enabled !== false;
  }

  /**
   * Persist one record. Throws on disk failure (per NoSilentFallback —
   * callers decide whether to convert into a degradation event).
   */
  log(record: VerbosePromptRecord): void {
    if (!this.enabled) return;
    const dir = record.event.chapter !== undefined
      ? path.join(
          this.rootDir,
          ".swarm",
          "chapters",
          String(record.event.chapter).padStart(4, "0"),
          "llm-prompts",
        )
      : path.join(this.rootDir, ".swarm", "llm-prompts-pre-chapter");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${record.event.eventId}.json`);
    writeFileSync(file, JSON.stringify(record, null, 2), "utf-8");
  }

  /** Whether log() will actually write. Useful for tests / introspection. */
  isEnabled(): boolean {
    return this.enabled;
  }

  /** The configured root directory (i.e. the book dir). */
  root(): string {
    return this.rootDir;
  }
}
