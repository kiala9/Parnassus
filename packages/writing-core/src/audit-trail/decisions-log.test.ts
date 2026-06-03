import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EventBus } from "../events/event-bus.js";
import { DecisionsLog } from "./decisions-log.js";
import type { RouterDecisionEvent } from "@muses/writing-contracts";


describe("DecisionsLog", () => {
  let tmp: string;
  let bus: EventBus;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-dec-"));
    bus = new EventBus();
  });

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it("creates .swarm/decisions.jsonl in the rootDir", () => {
    const log = new DecisionsLog({ rootDir: tmp });
    log.attach(bus);
    expect(log.filePath()).toBe(
      path.join(tmp, ".swarm", "decisions.jsonl"),
    );
    expect(existsSync(path.join(tmp, ".swarm"))).toBe(true);
  });

  it("appends consequential events (proposal / audit / pipeline / etc.)", () => {
    const log = new DecisionsLog({ rootDir: tmp });
    log.attach(bus);

    bus.emit({
      type: "pipeline.transition",
      eventId: "e1",
      timestamp: "2026-05-21T10:00:00Z",
      bookId: "b",
      chapter: 1,
      from: "idle",
      to: "awaiting_plan",
      trigger: "user-invoke",
    });
    bus.emit({
      type: "proposal.lifecycle",
      eventId: "e2",
      timestamp: "2026-05-21T10:01:00Z",
      bookId: "b",
      chapter: 1,
      proposalId: "p1",
      action: "created",
      actor: "system",
    });

    const lines = readFileSync(log.filePath(), "utf-8").trim().split("\n");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!) as { type: string };
    const second = JSON.parse(lines[1]!) as { type: string };
    expect(first.type).toBe("pipeline.transition");
    expect(second.type).toBe("proposal.lifecycle");
  });

  it("does NOT record llm.call events by default", () => {
    const log = new DecisionsLog({ rootDir: tmp });
    log.attach(bus);
    bus.emit({
      type: "llm.call",
      eventId: "e1",
      timestamp: "2026-05-21T10:00:00Z",
      bookId: "b",
      agent: "writer",
      stage: "writing",
      route: {
        provider: "mock",
        model: "m",
        temperature: 0.5,
        matched: true,
      },
      promptHash: "h",
      durationMs: 10,
      status: "success",
    });
    expect(existsSync(log.filePath())).toBe(false);
  });

  it("records degradation events (NoSilentFallback)", () => {
    const log = new DecisionsLog({ rootDir: tmp });
    log.attach(bus);
    bus.emit({
      type: "degradation",
      eventId: "d1",
      timestamp: "2026-05-21T10:00:00Z",
      bookId: "b",
      source: "router",
      reason: "no match",
      attemptedAction: "writer route",
      fallbackAction: "default",
    });
    expect(existsSync(log.filePath())).toBe(true);
    const content = readFileSync(log.filePath(), "utf-8");
    expect(content).toContain("degradation");
  });

  it("detach stops recording further events", () => {
    const log = new DecisionsLog({ rootDir: tmp });
    log.attach(bus);
    bus.emit({
      type: "pipeline.transition",
      eventId: "e1",
      timestamp: "x",
      bookId: "b",
      from: "idle",
      to: "awaiting_plan",
      trigger: "user-invoke",
    });
    log.detach();
    bus.emit({
      type: "pipeline.transition",
      eventId: "e2",
      timestamp: "x",
      bookId: "b",
      from: "awaiting_plan",
      to: "planning",
      trigger: "user-invoke",
    });
    const lines = readFileSync(log.filePath(), "utf-8").trim().split("\n");
    expect(lines).toHaveLength(1);
  });

  it("records router.decision events into decisions.jsonl by default", () => {
    const log = new DecisionsLog({ rootDir: tmp });
    log.attach(bus);

    const event: RouterDecisionEvent = {
      type: "router.decision",
      eventId: "evt-1",
      timestamp: "2026-05-28T10:00:00.000Z",
      bookId: "book-1",
      query: { agent: "writer" },
      resolved: {
        matched: false,
        provider: "anthropic",
        model: "claude-sonnet-4",
        temperature: 0.7,
      },
      reason: "defaults-fallback",
    };
    bus.emit(event);

    const lines = readFileSync(log.filePath(), "utf-8").trim().split("\n");
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!);
    expect(parsed.type).toBe("router.decision");
    expect(parsed.resolved.model).toBe("claude-sonnet-4");
  });

  it("records decision.lifecycle events", () => {
    // Build a DecisionsLog over a temp dir + an EventBus, emit a decision.lifecycle,
    // assert the jsonl line is appended. (Follow the existing test's harness for
    // tmp rootDir + bus wiring.)
    const log = new DecisionsLog({ rootDir: tmp });
    log.attach(bus);
    const ev = {
      type: "decision.lifecycle" as const,
      eventId: "e1", timestamp: "2026-06-02T00:00:00Z", bookId: "b1", chapter: 5,
      decisionId: "d1", text: "x", kind: "process" as const,
      action: "recorded" as const, actor: "orchestrator",
    };
    bus.emit(ev);
    const lines = readFileSync(log.filePath(), "utf-8").trim().split("\n");
    expect(lines.some((l) => l.includes('"decision.lifecycle"'))).toBe(true);
  });

  it("records taste.lifecycle events", () => {
    const log = new DecisionsLog({ rootDir: tmp });
    log.attach(bus);
    const ev = {
      type: "taste.lifecycle" as const,
      eventId: "e1",
      timestamp: "2026-06-03T00:00:00Z",
      bookId: "b1",
      chapter: 5,
      tasteRuleId: "t1",
      text: "少用比喻",
      category: "ai-tell" as const,
      action: "recorded" as const,
      actor: "orchestrator",
    };
    bus.emit(ev);
    expect(existsSync(log.filePath())).toBe(true);
    const lines = readFileSync(log.filePath(), "utf-8").trim().split("\n");
    expect(lines.some((l) => l.includes('"taste.lifecycle"'))).toBe(true);
  });
});
