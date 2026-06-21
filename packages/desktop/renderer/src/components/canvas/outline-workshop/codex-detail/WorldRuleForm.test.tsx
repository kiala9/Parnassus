// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { WorldRuleCodexDataSchema } from "@muses/writing-contracts";
import { WorldRuleForm } from "./WorldRuleForm.js";

const data = {
  ruleType: "power_ceiling" as const,
  scope: "universal" as const,
  constraints: ["内息不得越「化境」", "每用一次折一日寿"],
  forbiddenAbilities: ["无代价复活", "读心"],
  raw: "旧原文留底",
};

describe("WorldRuleForm", () => {
  afterEach(() => cleanup());

  it("renders ruleType and scope selects with current values", () => {
    render(<WorldRuleForm data={data} onChange={() => {}} />);
    const ruleTypeSelect = screen.getByDisplayValue("power_ceiling");
    expect(ruleTypeSelect).toBeDefined();
    const scopeSelect = screen.getByDisplayValue("universal");
    expect(scopeSelect).toBeDefined();
  });

  it("fires onChange with new ruleType", () => {
    const onChange = vi.fn();
    render(<WorldRuleForm data={data} onChange={onChange} />);
    fireEvent.change(screen.getByDisplayValue("power_ceiling"), {
      target: { value: "cost_rule" },
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].ruleType).toBe("cost_rule");
  });

  it("fires onChange with new scope", () => {
    const onChange = vi.fn();
    render(<WorldRuleForm data={data} onChange={onChange} />);
    fireEvent.change(screen.getByDisplayValue("universal"), {
      target: { value: "regional" },
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].scope).toBe("regional");
  });

  it("renders existing constraints and fires onChange when one edited", () => {
    const onChange = vi.fn();
    render(<WorldRuleForm data={data} onChange={onChange} />);
    const inputs = screen.getAllByDisplayValue(/内息|折一日寿/);
    expect(inputs).toHaveLength(2);
    fireEvent.change(inputs[0]!, { target: { value: "新约束" } });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].constraints[0]).toBe("新约束");
  });

  it("appends a constraint on + button", () => {
    const onChange = vi.fn();
    render(<WorldRuleForm data={data} onChange={onChange} />);
    const addBtn = screen.getByRole("button", { name: /加约束/ });
    fireEvent.click(addBtn);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].constraints).toHaveLength(3);
    expect(onChange.mock.calls[0]![0].constraints.slice(0, 2)).toEqual([
      "内息不得越「化境」",
      "每用一次折一日寿",
    ]);
  });

  it("removes a constraint on delete", () => {
    const onChange = vi.fn();
    render(<WorldRuleForm data={data} onChange={onChange} />);
    const removeBtns = screen.getAllByRole("button", { name: /移除 约束/ });
    // First remove = first constraint
    fireEvent.click(removeBtns[0]!);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].constraints).toEqual(["每用一次折一日寿"]);
  });

  it("fires onChange when raw textarea edited", () => {
    const onChange = vi.fn();
    render(<WorldRuleForm data={data} onChange={onChange} />);
    const textarea = screen.getByDisplayValue("旧原文留底");
    fireEvent.change(textarea, { target: { value: "新原文" } });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].raw).toBe("新原文");
  });

  it("emits a value that passes WorldRuleCodexDataSchema.parse", () => {
    const onChange = vi.fn();
    render(<WorldRuleForm data={data} onChange={onChange} />);
    fireEvent.change(screen.getByDisplayValue("power_ceiling"), {
      target: { value: "prohibition" },
    });
    WorldRuleCodexDataSchema.parse(onChange.mock.calls[0]![0]);
  });

  it("renders forbiddenAbilities chips via ChipList", () => {
    render(<WorldRuleForm data={data} onChange={() => {}} />);
    expect(screen.getByText("无代价复活")).toBeDefined();
    expect(screen.getByText("读心")).toBeDefined();
  });
});
