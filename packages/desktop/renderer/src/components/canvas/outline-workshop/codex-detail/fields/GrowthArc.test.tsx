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

const contracted = {
  initialFlaw: "逃避真相",
  currentStage: "自我接纳",
  milestoneChapters: [1, 14, 30],
  milestones: [
    { chapter: 1, promise: "立誓找出灭门真凶", status: "hit" as const },
    {
      chapter: 14,
      stage: "觉醒",
      promise: "第一次为陌生人与家族作对",
      status: "slipped" as const,
    },
    { chapter: 30, promise: "当众说出真相", status: "planned" as const },
  ],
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

  it("renders contract milestones: promise inputs and hit/slipped badges (planned hidden)", () => {
    const { container } = render(<GrowthArc value={contracted} onChange={() => {}} />);
    expect(screen.getByDisplayValue("立誓找出灭门真凶")).toBeDefined();
    expect(screen.getByDisplayValue("第一次为陌生人与家族作对")).toBeDefined();
    expect(screen.getByDisplayValue("当众说出真相")).toBeDefined();
    expect(screen.getByText("兑现")).toBeDefined();
    expect(screen.getByText("滑期")).toBeDefined();
    // planned 默认不显徽章
    expect(container.querySelectorAll(".arc-badge")).toHaveLength(2);
    expect(container.querySelector(".arcdot.st-hit")).not.toBeNull();
    expect(container.querySelector(".arcdot.st-slipped")).not.toBeNull();
  });

  it("upgrades legacy bare chapters into contract rows without touching disk shape", () => {
    const { container } = render(<GrowthArc value={arc} onChange={() => {}} />);
    const tags = [...container.querySelectorAll(".arcrow .ch-tag")].map(
      (el) => el.textContent,
    );
    expect(tags).toEqual(["CH.1", "CH.14", "CH.30"]);
    expect(screen.getAllByPlaceholderText("这一章要兑现什么…")).toHaveLength(3);
  });

  it("double-writes milestones + milestoneChapters when a promise is edited on legacy data", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={arc} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("契约 CH.1"), {
      target: { value: "查明真相" },
    });
    expect(onChange).toHaveBeenCalledOnce();
    const next = onChange.mock.calls[0]?.[0];
    expect(next).toBeDefined();
    expect(next!.milestones).toEqual([
      { chapter: 1, promise: "查明真相" },
      { chapter: 14, promise: "" },
      { chapter: 30, promise: "" },
    ]);
    expect(next!.milestoneChapters).toEqual([1, 14, 30]);
    CharacterGrowthArcSchema.parse(next);
  });

  it("keeps stage and status attached when the promise is edited", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={contracted} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("契约 CH.14"), {
      target: { value: "为陌生人顶撞家主" },
    });
    const next = onChange.mock.calls[0]?.[0];
    expect(next!.milestones?.[1]).toEqual({
      chapter: 14,
      stage: "觉醒",
      promise: "为陌生人顶撞家主",
      status: "slipped",
    });
    expect(next!.milestoneChapters).toEqual([1, 14, 30]);
    CharacterGrowthArcSchema.parse(next);
  });

  it("keeps the promise attached when a chapter number changes via the slider", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={contracted} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("slider", { name: "拖动调整 CH.14" }), {
      key: "ArrowRight",
    });
    const next = onChange.mock.calls[0]?.[0];
    expect(next!.milestones?.[1]).toEqual({
      chapter: 15,
      stage: "觉醒",
      promise: "第一次为陌生人与家族作对",
      status: "slipped",
    });
    expect(next!.milestoneChapters).toEqual([1, 15, 30]);
    CharacterGrowthArcSchema.parse(next);
  });

  it("double-writes both shapes when a milestone is added", () => {
    const onChange = vi.fn();
    render(<GrowthArc value={contracted} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /加里程碑/ }));
    const next = onChange.mock.calls[0]?.[0];
    expect(next!.milestones).toHaveLength(4);
    expect(next!.milestones?.[3]).toEqual({ chapter: 31, promise: "" });
    expect(next!.milestoneChapters).toEqual([1, 14, 30, 31]);
    CharacterGrowthArcSchema.parse(next);
  });

  it("shows the promise in the dot tooltip", () => {
    render(<GrowthArc value={contracted} onChange={() => {}} />);
    const dot = screen.getByRole("slider", { name: "拖动调整 CH.1" });
    expect(dot.getAttribute("title")).toBe("CH.1 · 已兑现 · 立誓找出灭门真凶");
  });

  it("degrades to a thumbnail track plus full list rows above 8 milestones", () => {
    const many = {
      ...arc,
      milestoneChapters: [5, 20, 35, 50, 65, 80, 95, 110, 125],
      milestones: [5, 20, 35, 50, 65, 80, 95, 110, 125].map((chapter) => ({
        chapter,
        promise: `契约${chapter}`,
      })),
    };
    const { container } = render(<GrowthArc value={many} onChange={() => {}} />);
    expect(container.querySelector(".arctrack-thumb")).not.toBeNull();
    // 时间轴上不再渲染逐点章节输入，9 个章节输入全部落在契约列表
    expect(container.querySelectorAll(".arcmile .ch-row")).toHaveLength(0);
    expect(screen.getAllByRole("slider")).toHaveLength(9);
    expect(screen.getByLabelText("列表章节 CH.125")).toBeDefined();
    expect(screen.getByDisplayValue("契约125")).toBeDefined();
    expect(
      screen.getAllByRole("button", { name: /移除里程碑 CH\./ }),
    ).toHaveLength(9);
  });

  it("degrades to dense mode when adjacent chapters are too close for the range", () => {
    const close = {
      ...arc,
      milestoneChapters: [10, 12],
      milestones: [
        { chapter: 10, promise: "甲" },
        { chapter: 12, promise: "乙" },
      ],
    };
    const { container } = render(
      <GrowthArc value={close} onChange={() => {}} plannedChapters={300} />,
    );
    expect(container.querySelector(".arctrack-thumb")).not.toBeNull();
    expect(screen.getByLabelText("列表章节 CH.12")).toBeDefined();
  });

  it("edits chapters and removes milestones from list rows in dense mode", () => {
    const onChange = vi.fn();
    const close = {
      ...arc,
      milestoneChapters: [10, 12],
      milestones: [
        { chapter: 10, promise: "甲" },
        { chapter: 12, promise: "乙" },
      ],
    };
    const { rerender } = render(
      <GrowthArc value={close} onChange={onChange} plannedChapters={300} />,
    );
    fireEvent.change(screen.getByLabelText("列表章节 CH.12"), {
      target: { value: "18" },
    });
    let next = onChange.mock.calls[0]?.[0];
    expect(next!.milestoneChapters).toEqual([10, 18]);
    expect(next!.milestones?.[1]).toEqual({ chapter: 18, promise: "乙" });
    rerender(
      <GrowthArc value={next} onChange={onChange} plannedChapters={300} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "移除里程碑 CH.10" }));
    next = onChange.mock.calls[1]?.[0];
    expect(next!.milestoneChapters).toEqual([18]);
    expect(next!.milestones).toEqual([{ chapter: 18, promise: "乙" }]);
    CharacterGrowthArcSchema.parse(next);
  });
});
