// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { RoutingOverlayPanel } from "./RoutingOverlayPanel";
import type { RouterConfig } from "@muses/writing-contracts";

afterEach(() => cleanup());

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({ profiles: [
    { id: 'openai', label: 'OpenAI', isEnabled: true, models: [
      { slug: 'gpt-5.1', name: 'GPT-5.1', enabled: true, capabilities: [] },
    ] },
    { id: 'anthropic', label: 'Anthropic', isEnabled: true, models: [
      { slug: 'claude-opus-4-7', name: 'Claude Opus 4.7', enabled: true, capabilities: [] },
    ] },
  ] }),
}))

// Isolate from SVG asset loading in jsdom — icon presence is not under test.
vi.mock('../../utils/model-icon', () => ({
  resolveModelIcon: () => undefined,
  isMonochromeModelIcon: () => false,
}))

const openSettings = vi.fn();
vi.mock('../../contexts/SettingsContext', () => ({
  useSettings: () => ({ openSettings, closeSettings: vi.fn() }),
}))

const DEFAULTS = { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 };
function cfg(agents: RouterConfig["agents"] = {}): RouterConfig {
  return { schemaVersion: 2, agents, defaults: DEFAULTS, allowStyleClassMixing: false };
}
function stubWindow(c: RouterConfig) {
  (globalThis.window as any).muses = {
    routing: { get: vi.fn(async () => c), set: vi.fn(), onUpdated: vi.fn(() => () => undefined) },
  };
}

describe("RoutingOverlayPanel", () => {
  it("renders header + all 9 agents (empty → fallback text)", async () => {
    stubWindow(cfg());
    render(<RoutingOverlayPanel onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText("模型路由")).toBeInTheDocument());
    expect(screen.getByText("各智能体当前调用的模型")).toBeInTheDocument();
    expect(screen.getByText("Writer")).toBeInTheDocument();
    expect(screen.getByText("Consolidator")).toBeInTheDocument();
    expect(screen.getAllByText("使用当前对话模型").length).toBe(9);
  });

  it("renders configured model names and sorts the primary first", async () => {
    stubWindow(cfg({
      writer: { models: [
        { id: "w1", provider: "anthropic", model: "claude-opus-4-7", primary: false, tags: [], temperature: 0.7 },
        { id: "w2", provider: "openai", model: "gpt-5.1", primary: true, tags: [], temperature: 0.7 },
      ] },
    } as RouterConfig["agents"]));
    render(<RoutingOverlayPanel onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText("GPT-5.1")).toBeInTheDocument());
    expect(screen.getByText("Claude Opus 4.7")).toBeInTheDocument();
    expect(screen.getByText("GPT-5.1").closest(".rtp-model")).toHaveClass("is-primary");
    // writer no longer shows the empty fallback → 8 empty agents remain
    expect(screen.getAllByText("使用当前对话模型").length).toBe(8);
  });

  it("deep-links to Settings routing then closes", async () => {
    stubWindow(cfg());
    const onClose = vi.fn();
    render(<RoutingOverlayPanel onClose={onClose} />);
    await waitFor(() => screen.getByText("在设置中编辑路由"));
    fireEvent.click(screen.getByText("在设置中编辑路由"));
    expect(openSettings).toHaveBeenCalledWith({ page: "routing" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape", async () => {
    stubWindow(cfg());
    const onClose = vi.fn();
    render(<RoutingOverlayPanel onClose={onClose} />);
    await waitFor(() => screen.getByText("模型路由"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
