// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { SettingsRoutingPage } from "./SettingsRoutingPage";
import type { RouterConfig } from "@muses/writing-contracts";

afterEach(() => {
  cleanup();
});

vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({ profiles: [
    { id: 'openai', label: 'OpenAI', isEnabled: true, models: [
      { slug: 'gpt-5.1', name: 'GPT-5.1', enabled: true, capabilities: [] },
    ] },
    { id: 'anthropic', label: 'Anthropic', isEnabled: true, models: [
      { slug: 'claude-opus-4-7', name: 'Claude Opus 4.7', enabled: true, capabilities: [] },
      { slug: 'claude-sonnet-4', name: 'Claude Sonnet 4', enabled: true, capabilities: [] },
      { slug: 'claude-haiku-4', name: 'Claude Haiku 4', enabled: true, capabilities: [] },
    ] },
  ] }),
}))

const baseCfg: RouterConfig = {
  defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
  routes: [
    { agent: "writer", model: "claude-opus-4-7", provider: "anthropic", temperature: 0.8 },
    { agent: "reviser", model: "claude-opus-4-7", provider: "anthropic", temperature: 0.8 },
    { agent: "auditor", model: "claude-haiku-4", provider: "anthropic", temperature: 0.3 },
  ],
  allowStyleClassMixing: false,
};

function stubWindow(initial: RouterConfig) {
  const setSpy = vi.fn(async () => ({ ok: true }));
  (globalThis.window as any).muses = {
    routing: {
      get: vi.fn(async () => initial),
      set: setSpy,
      onUpdated: vi.fn(() => () => undefined),
    },
  };
  return { setSpy };
}

describe("SettingsRoutingPage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders Simple view with 6 MAIN_AGENTS rows", async () => {
    stubWindow(baseCfg);
    render(<SettingsRoutingPage />);
    await waitFor(() => expect(screen.getByText("writer")).toBeInTheDocument());
    for (const name of ["writer", "reviser", "planner", "extractor", "reconciler", "auditor"]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
  });

  it("shows nudge when writer and reviser are different classes", async () => {
    stubWindow({
      ...baseCfg,
      routes: [
        { agent: "writer", model: "claude-opus-4-7", provider: "anthropic", temperature: 0.8 },
        { agent: "reviser", model: "claude-sonnet-4", provider: "anthropic", temperature: 0.7 },
      ],
    });
    render(<SettingsRoutingPage />);
    await waitFor(() =>
      expect(screen.getByText(/文风可能漂移/)).toBeInTheDocument(),
    );
  });

  it("hides nudge when writer and reviser share a class", async () => {
    stubWindow(baseCfg);
    render(<SettingsRoutingPage />);
    await waitFor(() => expect(screen.queryByText(/文风可能漂移/)).toBeNull());
  });

  it("Save calls routing.set with constructed RouterConfig", async () => {
    const { setSpy } = stubWindow(baseCfg);
    render(<SettingsRoutingPage />);
    await waitFor(() => screen.getByText("writer"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(setSpy).toHaveBeenCalledTimes(1));
  });

  it("switches to Advanced view when toggle clicked", async () => {
    stubWindow(baseCfg);
    render(<SettingsRoutingPage />);
    await waitFor(() => screen.getByText("writer"));
    fireEvent.click(screen.getByRole("button", { name: /advanced/i }));
    expect(screen.getByText(/add route/i)).toBeInTheDocument();
  });

  it("Advanced view shows hint when conditional routes exist & user toggles back to Simple", async () => {
    stubWindow({
      ...baseCfg,
      routes: [
        { agent: "writer", when: { chapterTag: "climax" }, model: "claude-opus-4-7", provider: "anthropic", temperature: 0.85 },
        { agent: "writer", model: "claude-sonnet-4", provider: "anthropic", temperature: 0.7 },
      ],
    });
    render(<SettingsRoutingPage />);
    await waitFor(() => screen.getByText("writer"));
    expect(screen.getByText(/这份 routing 包含高级 condition routing/)).toBeInTheDocument();
  });

  it("Simple view lists only MAIN_AGENTS, Advanced exposes all 13 in dropdown", async () => {
    stubWindow(baseCfg);
    const { container } = render(<SettingsRoutingPage />);
    await waitFor(() => screen.getByText("writer"));
    // Simple: count rows; expect 6
    expect(container.querySelectorAll("[data-row='agent']").length).toBe(6);
    fireEvent.click(screen.getByRole("button", { name: /advanced/i }));
    fireEvent.click(screen.getByRole("button", { name: /add route/i }));
    const dropdown = container.querySelector("select[data-field='agent']") as HTMLSelectElement;
    expect(dropdown.options.length).toBeGreaterThanOrEqual(13);
  });
});
