import { describe, expect, it } from "vitest";
import { EventBus } from "../events/event-bus.js";
import { PipelineStateMachine } from "./state-machine.js";

function makeSM() {
  const bus = new EventBus();
  const sm = new PipelineStateMachine({ bus, bookId: "book-1" });
  return { sm, bus };
}

describe("PipelineStateMachine", () => {
  it("starts in idle", () => {
    const { sm } = makeSM();
    expect(sm.phase()).toBe("idle");
  });

  it("allows the canonical happy path through the gates", () => {
    const { sm } = makeSM();
    sm.transitionTo("awaiting_plan", "user-invoke");
    sm.transitionTo("planning", "user-invoke");
    // Subproject E: planner halts at awaiting_plan_review; user-approve
    // moves it on to awaiting_compose.
    sm.transitionTo("awaiting_plan_review", "auto");
    sm.transitionTo("awaiting_compose", "user-approve");
    sm.transitionTo("composing", "auto");
    sm.transitionTo("awaiting_write", "auto");
    sm.transitionTo("writing", "user-invoke");
    sm.transitionTo("awaiting_review", "auto");
    expect(sm.phase()).toBe("awaiting_review");
  });

  it("forbids skipping the awaiting_review gate", () => {
    const { sm } = makeSM();
    sm.transitionTo("awaiting_plan", "user-invoke");
    sm.transitionTo("planning", "user-invoke");
    sm.transitionTo("awaiting_plan_review", "auto");
    sm.transitionTo("awaiting_compose", "user-approve");
    sm.transitionTo("composing", "auto");
    sm.transitionTo("awaiting_write", "auto");
    sm.transitionTo("writing", "user-invoke");
    sm.transitionTo("awaiting_review", "auto");
    expect(() => sm.transitionTo("extracting", "auto")).toThrow(
      /illegal pipeline transition/i,
    );
  });

  it("requires user-invoke to leave awaiting_review", () => {
    const { sm } = makeSM();
    // shortcut: jump straight to awaiting_review (still legal via writing → awaiting_review)
    sm.transitionTo("awaiting_plan", "user-invoke");
    sm.transitionTo("planning", "user-invoke");
    sm.transitionTo("awaiting_plan_review", "auto");
    sm.transitionTo("awaiting_compose", "user-approve");
    sm.transitionTo("composing", "auto");
    sm.transitionTo("awaiting_write", "auto");
    sm.transitionTo("writing", "user-invoke");
    sm.transitionTo("awaiting_review", "auto");
    // user-invoke is required; auto is forbidden
    expect(() => sm.transitionTo("awaiting_extract", "auto")).toThrow();
    sm.transitionTo("awaiting_extract", "user-invoke");
    expect(sm.phase()).toBe("awaiting_extract");
  });

  it("emits a pipeline.transition event on each transition", () => {
    const { sm, bus } = makeSM();
    sm.transitionTo("awaiting_plan", "user-invoke");
    sm.transitionTo("planning", "user-invoke");
    const events = bus.historyOf("pipeline.transition");
    expect(events).toHaveLength(2);
    expect(events[0]?.from).toBe("idle");
    expect(events[0]?.to).toBe("awaiting_plan");
    expect(events[1]?.from).toBe("awaiting_plan");
    expect(events[1]?.to).toBe("planning");
  });

  it("supports the rejection path from awaiting_review", () => {
    const { sm } = makeSM();
    sm.transitionTo("awaiting_plan", "user-invoke");
    sm.transitionTo("planning", "user-invoke");
    sm.transitionTo("awaiting_plan_review", "auto");
    sm.transitionTo("awaiting_compose", "user-approve");
    sm.transitionTo("composing", "auto");
    sm.transitionTo("awaiting_write", "auto");
    sm.transitionTo("writing", "user-invoke");
    sm.transitionTo("awaiting_review", "auto");
    sm.transitionTo("failed", "user-reject");
    expect(sm.phase()).toBe("failed");
  });

  it("tracks chapter context via setChapter", () => {
    const { sm } = makeSM();
    sm.setChapter(5);
    expect(sm.chapter()).toBe(5);
    expect(sm.snapshot().chapter).toBe(5);
  });
});

describe("Audit Token Economy v1: audit-first edges", () => {
  const makeAtPhase = (initialPhase: Parameters<PipelineStateMachine["transitionTo"]>[0]) =>
    new PipelineStateMachine({ bus: new EventBus(), bookId: "book-1", initialPhase });

  it("allows the approve-path prep: awaiting_decisions -> awaiting_extract (user-invoke)", () => {
    const sm = makeAtPhase("awaiting_decisions");
    sm.transitionTo("awaiting_extract", "user-invoke");
    expect(sm.phase()).toBe("awaiting_extract");
  });

  it("allows the approve-path return: awaiting_audit -> awaiting_decisions (auto)", () => {
    const sm = makeAtPhase("awaiting_audit");
    sm.transitionTo("awaiting_decisions", "auto");
    expect(sm.phase()).toBe("awaiting_decisions");
  });

  it("still forbids awaiting_extract -> revising", () => {
    const sm = makeAtPhase("awaiting_extract");
    expect(() => sm.transitionTo("revising", "user-invoke")).toThrow(/Illegal/);
  });

  it("commits phase before emit so transition listeners cannot veto", () => {
    const bus = new EventBus();
    const sm = new PipelineStateMachine({ bus, bookId: "book-1" });
    bus.on("pipeline.transition", () => {
      throw new Error("observer boom");
    });
    expect(() => sm.transitionTo("awaiting_plan", "user-invoke")).toThrow(/observer boom/);
    expect(sm.phase()).toBe("awaiting_plan");
  });

  it("forceTo also commits phase before emit", () => {
    const bus = new EventBus();
    const sm = new PipelineStateMachine({
      bus,
      bookId: "book-1",
      initialPhase: "awaiting_decisions",
      initialChapter: 3,
    });
    bus.on("pipeline.transition", () => {
      throw new Error("force observer boom");
    });
    expect(() => sm.forceTo("idle", { chapter: 3 })).toThrow(/force observer boom/);
    expect(sm.phase()).toBe("idle");
    expect(sm.chapter()).toBe(3);
  });

  it("hydrateTo updates phase/chapter without emitting pipeline.transition", () => {
    const bus = new EventBus();
    const sm = new PipelineStateMachine({
      bus,
      bookId: "book-1",
      initialPhase: "completed",
      initialChapter: 1,
    });
    let calls = 0;
    bus.on("pipeline.transition", () => {
      calls += 1;
      throw new Error("hydrate must not emit");
    });
    sm.hydrateTo("idle", { chapter: 4 });
    expect(sm.phase()).toBe("idle");
    expect(sm.chapter()).toBe(4);
    expect(calls).toBe(0);
    expect(bus.historyOf("pipeline.transition")).toHaveLength(0);
  });
});
