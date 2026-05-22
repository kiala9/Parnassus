import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LlmCallEvent } from "@muses/writing-contracts";
import {
  VerbosePromptLogger,
  type VerbosePromptRecord,
} from "./verbose-prompt-logger.js";

function makeEvent(overrides: Partial<LlmCallEvent> = {}): LlmCallEvent {
  return {
    type: "llm.call",
    eventId: "llm-abc-001",
    timestamp: "2026-05-22T10:00:00Z",
    bookId: "book-1",
    chapter: 1,
    agent: "writer",
    stage: "writing",
    route: {
      matched: true,
      matchedIndex: 0,
      provider: "mock",
      model: "mock-model",
      temperature: 0.7,
    },
    promptHash: "h",
    durationMs: 12,
    status: "success",
    tokens: { prompt: 100, completion: 200 },
    ...overrides,
  };
}

function makeRecord(overrides: {
  event?: Partial<LlmCallEvent>;
  messages?: VerbosePromptRecord["messages"];
  response?: string;
} = {}): VerbosePromptRecord {
  return {
    event: makeEvent(overrides.event),
    messages: overrides.messages ?? [
      { role: "system", content: "你是一位专业的中文网文作家" },
      { role: "user", content: "写第一章" },
    ],
    response: overrides.response ?? "林秋蹲在文书房窗外。",
  };
}

describe("VerbosePromptLogger", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-vpl-"));
  });

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // ignore Windows file-lock cleanup errors
    }
  });

  it("writes the record under .swarm/chapters/NNNN/llm-prompts/<eventId>.json when chapter is set", () => {
    const logger = new VerbosePromptLogger({ rootDir: tmp });
    const record = makeRecord({ event: { eventId: "llm-c1-001", chapter: 1 } });
    logger.log(record);
    const expected = path.join(
      tmp,
      ".swarm",
      "chapters",
      "0001",
      "llm-prompts",
      "llm-c1-001.json",
    );
    expect(existsSync(expected)).toBe(true);
    const parsed = JSON.parse(readFileSync(expected, "utf-8")) as VerbosePromptRecord;
    expect(parsed.event.eventId).toBe("llm-c1-001");
    expect(parsed.messages).toHaveLength(2);
    expect(parsed.messages[0]?.role).toBe("system");
    expect(parsed.response).toContain("林秋");
  });

  it("zero-pads chapter numbers to 4 digits", () => {
    const logger = new VerbosePromptLogger({ rootDir: tmp });
    logger.log(makeRecord({ event: { eventId: "e-12", chapter: 12 } }));
    logger.log(makeRecord({ event: { eventId: "e-123", chapter: 123 } }));
    expect(
      existsSync(
        path.join(tmp, ".swarm", "chapters", "0012", "llm-prompts", "e-12.json"),
      ),
    ).toBe(true);
    expect(
      existsSync(
        path.join(tmp, ".swarm", "chapters", "0123", "llm-prompts", "e-123.json"),
      ),
    ).toBe(true);
  });

  it("writes to .swarm/llm-prompts-pre-chapter/<eventId>.json when chapter is undefined", () => {
    const logger = new VerbosePromptLogger({ rootDir: tmp });
    const event = makeEvent();
    // Remove chapter to simulate Architect / book-bible calls.
    const { chapter: _omit, ...rest } = event;
    const record: VerbosePromptRecord = {
      event: rest as LlmCallEvent,
      messages: [{ role: "user", content: "build me a book bible" }],
      response: "...",
    };
    logger.log(record);
    const expected = path.join(
      tmp,
      ".swarm",
      "llm-prompts-pre-chapter",
      `${event.eventId}.json`,
    );
    expect(existsSync(expected)).toBe(true);
    expect(
      existsSync(path.join(tmp, ".swarm", "chapters")),
    ).toBe(false);
  });

  it("disabled mode skips writes entirely", () => {
    const logger = new VerbosePromptLogger({ rootDir: tmp, enabled: false });
    logger.log(makeRecord({ event: { eventId: "skipped" } }));
    // The .swarm tree should not have been created — even the directory.
    expect(existsSync(path.join(tmp, ".swarm", "chapters"))).toBe(false);
    expect(logger.isEnabled()).toBe(false);
  });

  it("multiple records produce distinct files, one per eventId", () => {
    const logger = new VerbosePromptLogger({ rootDir: tmp });
    logger.log(makeRecord({ event: { eventId: "llm-a", chapter: 1 } }));
    logger.log(makeRecord({ event: { eventId: "llm-b", chapter: 1 } }));
    logger.log(makeRecord({ event: { eventId: "llm-c", chapter: 1 } }));
    const dir = path.join(tmp, ".swarm", "chapters", "0001", "llm-prompts");
    const files = readdirSync(dir);
    expect(files.sort()).toEqual(["llm-a.json", "llm-b.json", "llm-c.json"]);
  });

  it("throws on disk failure (per NoSilentFallback)", () => {
    // Pointing rootDir at a path that conflicts with an existing file forces
    // mkdirSync to throw — proves we don't silently swallow.
    const file = path.join(tmp, "blocker");
    // Create a regular file where the .swarm dir wants to be.
    require("node:fs").writeFileSync(file, "x");
    const logger = new VerbosePromptLogger({ rootDir: file });
    expect(() => logger.log(makeRecord())).toThrow();
  });
});
