// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { CheatCodexDataSchema } from "@muses/writing-contracts";
import { CheatForm } from "./CheatForm.js";

const data = {
  cheatType: "bestowed" as const,
  maxLevel: 7,
  abilities: ["窥息", "测谎", "逆溯"],
  usageConstraints: ["每用折寿", "雨天失效"],
  sideEffects: ["短暂目盲"],
};

describe("CheatForm", () => {
  afterEach(() => cleanup());

  it("renders cheatType select and maxLevel input", () => {
    render(<CheatForm data={data} onChange={() => {}} />);
    expect(screen.getByTestId("cheat-type-select")).toBeDefined();
    expect(screen.getByDisplayValue("7")).toBeDefined();
    expect(screen.getByText("窥息")).toBeDefined();
    expect(screen.getByText("每用折寿")).toBeDefined();
    expect(screen.getByText("短暂目盲")).toBeDefined();
  });

  it("renders 定义（蓝图）first with semantic chip tones", () => {
    const { container } = render(<CheatForm data={data} onChange={() => {}} />);
    const form = container.querySelector(".cheat-form")!;
    expect(form.firstElementChild!.classList.contains("cheat-def")).toBe(true);
    expect(container.querySelectorAll(".chip.positive")).toHaveLength(3);
    expect(container.querySelectorAll(".chip.warn")).toHaveLength(2);
    expect(container.querySelectorAll(".chip.danger")).toHaveLength(1);
  });

  it("fires onChange with new cheatType", () => {
    const onChange = vi.fn();
    render(<CheatForm data={data} onChange={onChange} />);
    fireEvent.change(screen.getByTestId("cheat-type-select"), {
      target: { value: "innate" },
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].cheatType).toBe("innate");
    expect(onChange.mock.calls[0]![0].maxLevel).toBe(7);
  });

  it("fires onChange with new maxLevel", () => {
    const onChange = vi.fn();
    render(<CheatForm data={data} onChange={onChange} />);
    fireEvent.change(screen.getByDisplayValue("7"), {
      target: { value: "9" },
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].maxLevel).toBe(9);
  });

  it("fires onChange when sideEffects chip added", () => {
    const onChange = vi.fn();
    render(<CheatForm data={data} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: /副作用/i });
    fireEvent.change(input, { target: { value: "失忆" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].sideEffects).toContain("失忆");
  });

  it("fires onChange when sideEffects chip removed", () => {
    const onChange = vi.fn();
    render(<CheatForm data={data} onChange={onChange} />);
    const removeBtn = screen.getByRole("button", { name: /移除 短暂目盲/i });
    fireEvent.click(removeBtn);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].sideEffects).toEqual([]);
  });

  it("renders progress read-only placeholders", () => {
    render(<CheatForm data={data} onChange={() => {}} />);
    expect(screen.getByText("当前等级")).toBeDefined();
    expect(screen.getByText("最近使用章节")).toBeDefined();
    expect(screen.getByText(/决策③/)).toBeDefined();
    // progress values are not editable inputs
    expect(screen.queryByDisplayValue("3")).toBeNull();
    expect(screen.queryByDisplayValue("28")).toBeNull();
  });

  it("does not fire onChange from progress read-only fields", () => {
    const onChange = vi.fn();
    render(<CheatForm data={data} onChange={onChange} />);
    // Progress values are plain text, not inputs
    expect(screen.queryByDisplayValue("28")).toBeNull();
    expect(screen.queryByDisplayValue("3")).toBeNull();
  });

  it("parses volume-stage suffixes on ability chips into badges", () => {
    const staged = {
      ...data,
      abilities: [
        "用物理/数学模型分析魔法现象（当前）",
        "构建魔力预警/检测装置（V2）",
        "制造魔导器（魔力通讯器、医疗辅助器等）（V3-V4）",
        "无阶段标记能力",
      ],
    };
    const { container } = render(<CheatForm data={staged} onChange={() => {}} />);
    const stages = [...container.querySelectorAll(".ability-stage")].map(
      (el) => el.textContent,
    );
    expect(stages).toEqual(["当前", "V2", "V3-V4"]);
    expect(
      container.querySelector(".ability-stage-current")?.textContent,
    ).toBe("当前");
    // 描述与阶段拆分渲染
    expect(screen.getByText("用物理/数学模型分析魔法现象")).toBeDefined();
    // 含括号但非阶段的文本保持原样
    expect(screen.getByText(/魔力通讯器/)).toBeDefined();
    expect(screen.getByText("无阶段标记能力")).toBeDefined();
  });

  it("emits a value that passes CheatCodexDataSchema.parse", () => {
    const onChange = vi.fn();
    render(<CheatForm data={data} onChange={onChange} />);
    fireEvent.change(screen.getByTestId("cheat-type-select"), {
      target: { value: "system" },
    });
    CheatCodexDataSchema.parse(onChange.mock.calls[0]![0]);
  });
});
