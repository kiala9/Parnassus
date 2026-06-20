// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { GlossaryCodexDataSchema } from "@muses/writing-contracts";
import { GlossaryForm } from "./GlossaryForm.js";

const data = {
  fields: {
    暗影组织: "隐于江湖的杀手网络，以铜牌为信。",
    城西废宅: "挂有师父年轻时画像的神秘宅院。",
  },
};

describe("GlossaryForm", () => {
  afterEach(() => cleanup());

  it("renders existing KV rows", () => {
    render(<GlossaryForm data={data} onChange={() => {}} />);
    expect(screen.getByText("暗影组织")).toBeDefined();
    expect(screen.getByDisplayValue("隐于江湖的杀手网络，以铜牌为信。")).toBeDefined();
    expect(screen.getByText("城西废宅")).toBeDefined();
  });

  it("fires onChange when value edited", () => {
    const onChange = vi.fn();
    render(<GlossaryForm data={data} onChange={onChange} />);
    const input = screen.getByDisplayValue("隐于江湖的杀手网络，以铜牌为信。");
    fireEvent.change(input, { target: { value: "新值" } });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].fields["暗影组织"]).toBe("新值");
    expect(onChange.mock.calls[0]![0].fields["城西废宅"]).toBe(data.fields["城西废宅"]);
  });

  it("fires onChange when new KV added", () => {
    const onChange = vi.fn();
    render(<GlossaryForm data={data} onChange={onChange} />);
    const newKey = screen.getByRole("textbox", { name: /新键/i });
    const newValue = screen.getByRole("textbox", { name: /^值$/i });
    fireEvent.change(newKey, { target: { value: "新条目" } });
    fireEvent.change(newValue, { target: { value: "新条目的解释" } });
    const addBtn = screen.getByRole("button", { name: /添加键值/i });
    fireEvent.click(addBtn);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].fields["新条目"]).toBe("新条目的解释");
    expect(Object.keys(onChange.mock.calls[0]![0].fields)).toHaveLength(3);
  });

  it("fires onChange when KV removed", () => {
    const onChange = vi.fn();
    render(<GlossaryForm data={data} onChange={onChange} />);
    const removeBtn = screen.getByRole("button", { name: /移除 暗影组织/i });
    fireEvent.click(removeBtn);
    expect(onChange).toHaveBeenCalledOnce();
    expect(Object.keys(onChange.mock.calls[0]![0].fields)).toEqual(["城西废宅"]);
  });

  it("emits a value that passes GlossaryCodexDataSchema.parse", () => {
    const onChange = vi.fn();
    render(<GlossaryForm data={data} onChange={onChange} />);
    const input = screen.getByDisplayValue("隐于江湖的杀手网络，以铜牌为信。");
    fireEvent.change(input, { target: { value: "新值" } });
    GlossaryCodexDataSchema.parse(onChange.mock.calls[0]![0]);
  });
});
