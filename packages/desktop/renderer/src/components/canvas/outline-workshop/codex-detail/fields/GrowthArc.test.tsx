// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { CharacterGrowthArcSchema } from "@muses/writing-contracts";
import { GrowthArc } from "./GrowthArc.js";

const arc = {
  initialFlaw: "逃避真相",
  currentStage: "自我接纳",
  milestoneChapters: [1, 14, 30],
};

describe("GrowthArc", () => {
  afterEach(() => cleanup());

  it("renders initial flaw and current stage", () => {
    render(<GrowthArc value={arc} onChange={() => {}} />);
    expect(screen.getByDisplayValue("逃避真相")).toBeDefined();
    expect(screen.getByDisplayValue("自我接纳")).toBeDefined();
    const inputs = screen.getAllByRole("spinbutton");
    expect(inputs.map((el) => (el as HTMLInputElement).value)).toEqual(["1", "14", "30"]);
  });

  it("fires onChange when initialFlaw changes", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={arc} onChange={onChange} />);
    const input = screen.getByDisplayValue("逃避真相");
    fireEvent.change(input, { target: { value: "畏惧权势" } });
    expect(onChange).toHaveBeenCalledOnce();
    const arg = onChange.mock.calls[0]?.[0];
    expect(arg).toBeDefined();
    expect(arg!.initialFlaw).toBe("畏惧权势");
    expect(arg!.currentStage).toBe("自我接纳");
    expect(arg!.milestoneChapters).toEqual([1, 14, 30]);
  });

  it("fires onChange when currentStage changes", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={arc} onChange={onChange} />);
    const input = screen.getByDisplayValue("自我接纳");
    fireEvent.change(input, { target: { value: "接纳" } });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]?.[0].currentStage).toBe("接纳");
  });

  it("appends a milestone chapter on + click", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={arc} onChange={onChange} />);
    const add = screen.getByRole("button", { name: /加里程碑|add milestone/i });
    fireEvent.click(add);
    expect(onChange).toHaveBeenCalledOnce();
    const next = onChange.mock.calls[0]?.[0];
    expect(next).toBeDefined();
    expect(next!.milestoneChapters).toHaveLength(4);
    expect(next!.milestoneChapters.slice(0, 3)).toEqual([1, 14, 30]);
    expect(next!.milestoneChapters[3]).toBeGreaterThan(30);
  });

  it("removes a milestone chapter on remove click", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={arc} onChange={onChange} />);
    const remove = screen.getByRole("button", { name: /移除.*CH.14/i });
    fireEvent.click(remove);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]?.[0].milestoneChapters).toEqual([1, 30]);
  });

  it("edits a milestone chapter number", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={arc} onChange={onChange} />);
    const inputs = screen.getAllByRole("spinbutton");
    const inputFor14 = inputs.find((el) => (el as HTMLInputElement).value === "14");
    expect(inputFor14).toBeDefined();
    fireEvent.change(inputFor14!, { target: { value: "18" } });
    expect(onChange).toHaveBeenCalledOnce();
    const next = onChange.mock.calls[0]?.[0];
    expect(next).toBeDefined();
    expect(next!.milestoneChapters).toContain(18);
    expect(next!.milestoneChapters).not.toContain(14);
    expect(next!.milestoneChapters).toHaveLength(3);
    CharacterGrowthArcSchema.parse(next);
  });

  it("emits a value that passes CharacterGrowthArcSchema.parse", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={arc} onChange={onChange} />);
    fireEvent.change(screen.getByDisplayValue("逃避真相"), { target: { value: "X" } });
    const emitted = onChange.mock.calls[0]?.[0];
    expect(emitted).toBeDefined();
    CharacterGrowthArcSchema.parse(emitted);
  });

  it("shows empty + placeholder when value is undefined", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={undefined} onChange={onChange} />);
    expect(screen.getByPlaceholderText("初始缺陷")).toBeDefined();
    expect(screen.getByPlaceholderText("当前阶段")).toBeDefined();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /加里程碑|add milestone/i }));
    expect(onChange).toHaveBeenCalledOnce();
    const next = onChange.mock.calls[0]?.[0];
    expect(next).toBeDefined();
    expect(next!.initialFlaw).toBe("");
    expect(next!.currentStage).toBe("");
    expect(next!.milestoneChapters).toEqual([1]);
    CharacterGrowthArcSchema.parse(next);
  });
});
