// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ChipList } from "./ChipList.js";

afterEach(() => cleanup());

describe("ChipList", () => {
  it("renders existing chips with remove buttons", () => {
    render(<ChipList label="禁用词" values={["卧槽", "OK"]} onChange={() => {}} />);
    expect(screen.getByText("卧槽")).toBeDefined();
    expect(screen.getByText("OK")).toBeDefined();
  });

  it("removes a chip on × click", () => {
    const onChange = vi.fn();
    render(<ChipList label="禁用词" values={["卧槽", "OK"]} onChange={onChange} />);
    const removeBtn = screen.getAllByRole("button", { name: /移除/ })[0];
    expect(removeBtn).toBeDefined();
    fireEvent.click(removeBtn!);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]?.[0]).toEqual(["OK"]);
  });

  it("adds a chip on Enter key", () => {
    const onChange = vi.fn();
    render(<ChipList label="禁用词" values={[]} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: /禁用词/ });
    fireEvent.change(input, { target: { value: "宝贝" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]?.[0]).toEqual(["宝贝"]);
  });

  it("does not add empty chip on Enter", () => {
    const onChange = vi.fn();
    render(<ChipList label="禁用词" values={[]} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: /禁用词/ });
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not add duplicate chip", () => {
    const onChange = vi.fn();
    render(<ChipList label="禁用词" values={["卧槽"]} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: /禁用词/ });
    fireEvent.change(input, { target: { value: "卧槽" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("clears input after adding", () => {
    const onChange = vi.fn();
    render(<ChipList label="禁用词" values={[]} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: /禁用词/ }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "宝贝" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("");
  });

  it("applies tone class to chips", () => {
    render(<ChipList label="禁用词" values={["卧槽"]} tone="danger" onChange={() => {}} />);
    const chip = screen.getByText("卧槽").closest(".chip");
    expect(chip?.className).toContain("danger");
  });

  it("renders label and fieldPath", () => {
    render(<ChipList label="禁用词" values={[]} fieldPath="voice.forbiddenWords[]" onChange={() => {}} />);
    expect(screen.getByText("禁用词")).toBeDefined();
    expect(screen.getByText("voice.forbiddenWords[]")).toBeDefined();
  });
});
