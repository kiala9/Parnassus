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

  it("lays out the chapter number inline with the CH. prefix under each dot", () => {
    const { container } = render(<GrowthArc value={arc} onChange={() => {}} />);
    const rows = container.querySelectorAll(".ch-row");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.querySelector(".ch-prefix")?.textContent).toBe("CH.");
      expect(row.querySelector(".chapter-input")).not.toBeNull();
    }
  });

  it("positions milestone dots proportionally along the track", () => {
    const { container } = render(<GrowthArc value={arc} onChange={() => {}} />);
    const miles = [...container.querySelectorAll<HTMLElement>(".arcmile")];
    const lefts = miles.map((el) => parseFloat(el.style.left));
    expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
    expect(lefts[0]).toBe(0);
    expect(lefts[lefts.length - 1]!).toBeLessThan(100);
  });

  it("milestone dots are sliders adjustable via keyboard", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={arc} onChange={onChange} />);
    const slider = screen.getByRole("slider", { name: "拖动调整 CH.14" });
    expect(slider.getAttribute("aria-valuenow")).toBe("14");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledOnce();
    const next = onChange.mock.calls[0]?.[0];
    expect(next).toBeDefined();
    expect(next!.milestoneChapters).toContain(15);
    expect(next!.milestoneChapters).not.toContain(14);
    CharacterGrowthArcSchema.parse(next);
  });

  it("clamps keyboard adjustment at chapter 1", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={arc} onChange={onChange} />);
    const slider = screen.getByRole("slider", { name: "拖动调整 CH.1" });
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses the bible planned chapter count as the track range", () => {
    const { container } = render(
      <GrowthArc value={arc} onChange={() => {}} plannedChapters={300} />,
    );
    const slider = screen.getByRole("slider", { name: "拖动调整 CH.30" });
    expect(slider.getAttribute("aria-valuemax")).toBe("300");
    expect(screen.getByText("1 — 300")).toBeDefined();
    const miles = [...container.querySelectorAll<HTMLElement>(".arcmile")];
    const last = miles[miles.length - 1]!;
    // CH.30 of 300 → (30-1)/(300-1) ≈ 9.7%
    expect(parseFloat(last.style.left)).toBeGreaterThan(9.5);
    expect(parseFloat(last.style.left)).toBeLessThan(9.9);
  });

  it("never squeezes the range below an out-of-plan milestone", () => {
    const big = { ...arc, milestoneChapters: [1, 500] };
    render(<GrowthArc value={big} onChange={() => {}} plannedChapters={300} />);
    const slider = screen.getByRole("slider", { name: "拖动调整 CH.500" });
    expect(slider.getAttribute("aria-valuemax")).toBe("500");
  });

  it("shows a dashed empty-state add control instead of a bare track", () => {
    const onChange = vi.fn();
    const empty = { ...arc, milestoneChapters: [] };
    const { container } = render(
      <GrowthArc value={empty} onChange={onChange} plannedChapters={300} />,
    );
    expect(container.querySelector(".arctrack-empty")).not.toBeNull();
    expect(container.querySelector(".arctrack-line")).toBeNull();
    expect(screen.getByText(/全书计划 300 章/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /加里程碑/ }));
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]?.[0].milestoneChapters).toEqual([1]);
  });

  it("renders a static 暂无里程碑 placeholder alongside the empty add control", () => {
    const empty = { ...arc, milestoneChapters: [] };
    render(<GrowthArc value={empty} onChange={() => {}} />);
    // 编辑态下由 CSS 隐藏、只读禁用态下翻显（display 切换在样式层，jsdom 不断言）
    expect(screen.getByTestId("growth-arc-empty-readonly")).toBeDefined();
    expect(screen.getByText("暂无里程碑")).toBeDefined();
  });
});
