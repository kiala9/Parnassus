// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { RoutingOverlayPanel } from "./RoutingOverlayPanel";
import type { RouterConfig } from "@muses/writing-contracts";
import { ROUTABLE_AGENTS, AGENT_META } from "@muses/writing-contracts";

afterEach(() => cleanup());

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({ profiles: [
    { id: 'openai', label: 'OpenAI', isEnabled: true, models: [
      { slug: 'gpt-5.1', name: 'GPT-5.1', enabled: true, capabilities: [] },
    ] },
    { id: 'anthropic', label: 'Anthropic', isEnabled: true, models: [
      { slug: 'claude-opus-4-7', name: 'Claude Opus 4.7', enabled: true, capabilities: [] },
      { slug: 'claude-sonnet-4', name: 'Claude Sonnet 4', enabled: true, capabilities: [] },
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
  it("overview shows default model at center with all inherited agents as ring chips", async () => {
    stubWindow(cfg());
    render(<RoutingOverlayPanel onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByText("模型路由")).toBeInTheDocument());
    expect(screen.getByText("各智能体当前调用的模型")).toBeInTheDocument();

    // Center: the default model's resolved display name.
    expect(screen.getByText("Claude Sonnet 4")).toBeInTheDocument();
    // Meta line: every routable agent inherits the default (empty config).
    expect(
      screen.getByText(`默认 · ${ROUTABLE_AGENTS.length} inherited · 0 custom`),
    ).toBeInTheDocument();

    // Each inherited agent renders as a clickable ring chip carrying its role label.
    const chips = document.querySelectorAll(".rtp-chip");
    expect(chips.length).toBe(ROUTABLE_AGENTS.length);
    expect(screen.getByText(AGENT_META.writer.role)).toBeInTheDocument();
    expect(screen.getByText(AGENT_META.consolidator.role)).toBeInTheDocument();
  });

  it("clicking a ring chip drills into the agent timeline (details view)", async () => {
    stubWindow(cfg());
    render(<RoutingOverlayPanel onClose={() => undefined} />);
    await waitFor(() => screen.getByText("模型路由"));

    // No timeline / "Use as Default." until we drill in.
    expect(document.querySelector(".rtp-timeline")).toBeNull();
    expect(screen.queryByText("Use as Default.")).toBeNull();

    fireEvent.click(screen.getByText(AGENT_META.writer.role));

    await waitFor(() => expect(document.querySelector(".rtp-timeline")).not.toBeNull());
    // All routable agents inherit → "Use as Default." appears once per agent.
    expect(screen.getAllByText("Use as Default.").length).toBe(ROUTABLE_AGENTS.length);
    // Back affordance present in details view.
    expect(document.querySelector(".rtp-back")).not.toBeNull();
  });

  it("custom agent lists its model rows primary-first inside the details timeline", async () => {
    stubWindow(cfg({
      writer: { models: [
        { id: "w1", provider: "anthropic", model: "claude-opus-4-7", primary: false, tags: [], temperature: 0.7 },
        { id: "w2", provider: "openai", model: "gpt-5.1", primary: true, tags: [], temperature: 0.7 },
      ] },
    } as RouterConfig["agents"]));
    render(<RoutingOverlayPanel onClose={() => undefined} />);
    await waitFor(() => screen.getByText("模型路由"));

    // writer carries a custom route → 8 agents inherit, 1 custom.
    expect(
      screen.getByText(`默认 · ${ROUTABLE_AGENTS.length - 1} inherited · 1 custom`),
    ).toBeInTheDocument();
    // Custom model names live in details, not overview.
    expect(screen.queryByText("GPT-5.1")).toBeNull();

    // Drill into details via an inherited agent's ring chip.
    fireEvent.click(screen.getByText(AGENT_META.architect.role));
    await waitFor(() => expect(document.querySelector(".rtp-timeline")).not.toBeNull());

    // Both writer models now render; primary (GPT-5.1) carries is-primary.
    expect(screen.getByText("GPT-5.1")).toBeInTheDocument();
    expect(screen.getByText("Claude Opus 4.7")).toBeInTheDocument();
    expect(screen.getByText("GPT-5.1").closest(".rtp-model")).toHaveClass("is-primary");
    // Primary-first ordering within the writer node's rows.
    const rows = Array.from(document.querySelectorAll(".rtp-model-name")).map((n) => n.textContent);
    expect(rows.indexOf("GPT-5.1")).toBeLessThan(rows.indexOf("Claude Opus 4.7"));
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

  it("Escape steps details → overview, then overview → close", async () => {
    stubWindow(cfg());
    const onClose = vi.fn();
    render(<RoutingOverlayPanel onClose={onClose} />);
    await waitFor(() => screen.getByText("模型路由"));

    // Drill into details, then Esc returns to overview (does not close).
    fireEvent.click(screen.getByText(AGENT_META.writer.role));
    await waitFor(() => expect(document.querySelector(".rtp-timeline")).not.toBeNull());
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(document.querySelector(".rtp-timeline")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();

    // Second Esc from overview closes.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("the 详细 entry reaches the details view even when every agent is custom-routed (empty ring)", async () => {
    const allCustom = Object.fromEntries(
      ROUTABLE_AGENTS.map((a) => [
        a,
        { models: [{ id: `${a}-1`, provider: "anthropic", model: "claude-sonnet-4", primary: true, tags: [], temperature: 0.7 }] },
      ]),
    ) as RouterConfig["agents"];
    stubWindow(cfg(allCustom));
    render(<RoutingOverlayPanel onClose={() => undefined} />);
    await waitFor(() => screen.getByText("模型路由"));

    // Every agent is custom → the ring has no inherited chips to drill in through.
    expect(document.querySelectorAll(".rtp-chip").length).toBe(0);
    expect(document.querySelector(".rtp-timeline")).toBeNull();

    // The 详细 entry is still present and opens the details timeline.
    fireEvent.click(screen.getByRole("button", { name: /详细/ }));
    await waitFor(() => expect(document.querySelector(".rtp-timeline")).not.toBeNull());
    expect(document.querySelector(".rtp-back")).not.toBeNull();
  });
});
