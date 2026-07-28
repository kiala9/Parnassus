// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditModelModal } from "./EditModelModal";
import type { ModelRoute } from "@muses/writing-contracts";
import type { ComposerModelOption } from "../../utils/model-selection";

afterEach(() => cleanup());

const options = [
  { key: "anthropic::claude-opus-4-6", provider: { id: "anthropic", label: "Anthropic" } as any, model: { slug: "claude-opus-4-6", name: "Claude Opus 4.6", enabled: true } as any },
  { key: "anthropic::claude-sonnet-4-6", provider: { id: "anthropic", label: "Anthropic" } as any, model: { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", enabled: true } as any },
] as unknown as ComposerModelOption[];

const base: ModelRoute = {
  id: "m1", provider: "anthropic", model: "claude-opus-4-6", primary: false,
  tags: ["climax"], temperature: 0.8, contextWindow: 200000, maxTokens: 8192,
};

const meta = { agent: "writer" as const, muse: "厄拉托", role: "Writer" };

describe("EditModelModal", () => {
  it("toggles primary via the star, toggles beat tags (zh label → en enum), saves mapped draft", () => {
    const onSave = vi.fn();
    render(<EditModelModal meta={meta} model={base} isNew={false} modelOptions={options} onClose={() => {}} onSave={onSave} onDelete={() => {}} />);
    fireEvent.click(screen.getByLabelText("设为主要模型"));      // star → primary true
    fireEvent.click(screen.getByRole("button", { name: "日常" })); // add filler
    fireEvent.click(screen.getByRole("button", { name: "高潮" })); // remove climax
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const saved = onSave.mock.calls[0]![0] as ModelRoute;
    expect(saved.primary).toBe(true);
    expect(saved.tags).toEqual(["filler"]);
  });

  it("changing the model via the ModelPicker updates provider+model", () => {
    const onSave = vi.fn();
    render(<EditModelModal meta={meta} model={base} isNew={false} modelOptions={options} onClose={() => {}} onSave={onSave} onDelete={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "模型" }));
    fireEvent.click(screen.getByText("Claude Sonnet 4.6"));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const saved = onSave.mock.calls[0]![0] as ModelRoute;
    expect(saved.model).toBe("claude-sonnet-4-6");
    expect(saved.provider).toBe("anthropic");
  });

  it("shows delete only when editing existing; calls onDelete with id", () => {
    const onDelete = vi.fn();
    const { rerender } = render(<EditModelModal meta={meta} model={base} isNew={true} modelOptions={options} onClose={() => {}} onSave={() => {}} onDelete={onDelete} />);
    expect(screen.queryByRole("button", { name: "删除" })).toBeNull();
    rerender(<EditModelModal meta={meta} model={base} isNew={false} modelOptions={options} onClose={() => {}} onSave={() => {}} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    expect(onDelete).toHaveBeenCalledWith("m1");
  });

  it("Escape closes the modal without bubbling to an outer (parent) document handler", () => {
    const onClose = vi.fn();
    const outer = vi.fn();
    document.addEventListener("keydown", outer); // bubble-phase, mirrors SettingsModal's handler
    render(<EditModelModal meta={meta} model={base} isNew={false} modelOptions={options} onClose={onClose} onSave={() => {}} onDelete={() => {}} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
    document.removeEventListener("keydown", outer);
  });

  const reasoningOptions = (efforts: string[]) =>
    [
      {
        key: "opencode-go::deepseek-v4-pro",
        provider: { id: "opencode-go", label: "OpenCode Go" } as any,
        model: { slug: "deepseek-v4-pro", name: "DeepSeek V4 Pro", enabled: true, profile: { reasoningEfforts: efforts } } as any,
      },
    ] as unknown as ComposerModelOption[];
  const dsModel: ModelRoute = {
    id: "m1", provider: "opencode-go", model: "deepseek-v4-pro", primary: true, tags: [], temperature: 0.7,
  };

  it("shows the 推理强度 selector with the model's supported levels", () => {
    render(<EditModelModal meta={meta} model={dsModel} isNew={false} modelOptions={reasoningOptions(["high", "xhigh"])} onClose={() => {}} onSave={() => {}} onDelete={() => {}} />);
    expect(screen.getByText("推理强度")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("推理强度")); // open the dropdown
    expect(screen.getByText("High")).toBeInTheDocument();
    expect(screen.getByText("XHigh")).toBeInTheDocument();
    const menuLayer = document.querySelector(".chip-select-menu");
    const modal = document.querySelector(".rt-modal");
    expect(menuLayer).not.toBeNull();
    expect(modal?.contains(menuLayer)).toBe(false);
  });

  it("keeps model and reasoning menus mutually exclusive", async () => {
    const user = userEvent.setup();
    render(<EditModelModal meta={meta} model={dsModel} isNew={false} modelOptions={reasoningOptions(["high", "xhigh"])} onClose={() => {}} onSave={() => {}} onDelete={() => {}} />);
    const modelTrigger = screen.getByRole("button", { name: "模型" });
    const reasoningTrigger = screen.getByRole("button", { name: "推理强度" });

    await user.click(modelTrigger);
    expect(screen.getByLabelText("搜索模型")).toBeInTheDocument();
    expect(modelTrigger).toHaveAttribute("aria-expanded", "true");

    await user.click(reasoningTrigger);
    expect(screen.queryByLabelText("搜索模型")).not.toBeInTheDocument();
    expect(modelTrigger).toHaveAttribute("aria-expanded", "false");
    expect(reasoningTrigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("High")).toBeInTheDocument();
  });

  it("hides the selector and shows a note for a non-reasoning model", () => {
    render(<EditModelModal meta={meta} model={dsModel} isNew={false} modelOptions={reasoningOptions([])} onClose={() => {}} onSave={() => {}} onDelete={() => {}} />);
    expect(screen.getByText("该模型不支持推理")).toBeInTheDocument();
    expect(screen.queryByLabelText("推理强度")).toBeNull();
  });

  it("saving writes the chosen reasoningEffort", () => {
    const onSave = vi.fn();
    render(<EditModelModal meta={meta} model={dsModel} isNew={false} modelOptions={reasoningOptions(["high", "xhigh"])} onClose={() => {}} onSave={onSave} onDelete={() => {}} />);
    fireEvent.click(screen.getByLabelText("推理强度")); // open
    fireEvent.click(screen.getByText("XHigh"));          // pick
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const saved = onSave.mock.calls[0]![0] as ModelRoute;
    expect(saved.reasoningEffort).toBe("xhigh");
  });

  it("clamps non-positive contextWindow / maxTokens to undefined (schema requires positive)", () => {
    const onSave = vi.fn();
    render(<EditModelModal meta={meta} model={base} isNew={false} modelOptions={options} onClose={() => {}} onSave={onSave} onDelete={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "高级设置" })); // expand advanced
    const nums = screen.getAllByRole("spinbutton");
    fireEvent.change(nums[0]!, { target: { value: "0" } }); // contextWindow
    fireEvent.change(nums[1]!, { target: { value: "0" } }); // maxTokens
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const saved = onSave.mock.calls[0]![0] as ModelRoute;
    expect(saved.contextWindow).toBeUndefined();
    expect(saved.maxTokens).toBeUndefined();
  });

  it("Escape closes ModelPicker first and restores 模型 trigger focus; second Escape closes the modal", async () => {
    const onClose = vi.fn();
    render(
      <EditModelModal
        meta={meta}
        model={base}
        isNew={false}
        modelOptions={options}
        onClose={onClose}
        onSave={() => {}}
        onDelete={() => {}}
      />,
    );
    const trigger = screen.getByRole("button", { name: "模型" });
    fireEvent.click(trigger);
    expect(screen.getByLabelText("搜索模型")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape", bubbles: true });
    expect(screen.queryByLabelText("搜索模型")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(trigger).toHaveFocus();
    });
    fireEvent.keyDown(document, { key: "Escape", bubbles: true });
    expect(onClose).toHaveBeenCalled();
  });
});
