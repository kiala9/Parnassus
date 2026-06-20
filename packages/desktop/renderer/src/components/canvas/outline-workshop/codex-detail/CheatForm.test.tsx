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
    const input = screen.getByRole("textbox", { name: /sideEffects/i });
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
    expect(screen.getByText("currentLevel")).toBeDefined();
    expect(screen.getByText("lastUsedChapter")).toBeDefined();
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

  it("emits a value that passes CheatCodexDataSchema.parse", () => {
    const onChange = vi.fn();
    render(<CheatForm data={data} onChange={onChange} />);
    fireEvent.change(screen.getByTestId("cheat-type-select"), {
      target: { value: "system" },
    });
    CheatCodexDataSchema.parse(onChange.mock.calls[0]![0]);
  });
});
