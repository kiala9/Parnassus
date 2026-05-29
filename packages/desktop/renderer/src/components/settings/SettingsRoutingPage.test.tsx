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

function agent(model: string, temperature = 0.7) {
  return { models: [{ id: `${model}-p`, provider: "anthropic", model, primary: true, tags: [], temperature }] };
}

// baseCfg: writer + reviser share the opus class (no nudge).
const baseCfg: RouterConfig = {
  schemaVersion: 2,
  agents: {
    writer: agent("claude-opus-4-7", 0.8),
    reviser: agent("claude-opus-4-7", 0.8),
    auditor: agent("claude-haiku-4", 0.3),
  },
  defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
  allowStyleClassMixing: false,
};

function stubWindow(initial: RouterConfig) {
  const setSpy = vi.fn(async (_next: RouterConfig) => ({ ok: true }));
  (globalThis.window as any).muses = {
    routing: {
      get: vi.fn(async () => initial),
      set: setSpy,
      onUpdated: vi.fn(() => () => undefined),
    },
  };
  return { setSpy };
}

describe("SettingsRoutingPage (v2 transitional)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders one row per routable agent", async () => {
    stubWindow(baseCfg);
    const { container } = render(<SettingsRoutingPage />);
    await waitFor(() => expect(screen.getByText("writer")).toBeInTheDocument());
    for (const id of ["writer", "architect", "reviser", "extractor", "reconciler", "auditor", "planner", "composer", "consolidator"]) {
      expect(screen.getByText(id)).toBeInTheDocument();
    }
    expect(container.querySelectorAll("[data-row='agent']").length).toBe(9);
  });

  it("shows nudge when writer and reviser are different classes", async () => {
    stubWindow({
      ...baseCfg,
      agents: {
        writer: agent("claude-opus-4-7", 0.8),
        reviser: agent("claude-sonnet-4", 0.7),
      },
    });
    render(<SettingsRoutingPage />);
    await waitFor(() => expect(screen.getByText(/文风可能漂移/)).toBeInTheDocument());
  });

  it("hides nudge when writer and reviser share a class", async () => {
    stubWindow(baseCfg);
    render(<SettingsRoutingPage />);
    await waitFor(() => screen.getByText("writer"));
    expect(screen.queryByText(/文风可能漂移/)).toBeNull();
  });

  it("Save calls routing.set with a v2 RouterConfig", async () => {
    const { setSpy } = stubWindow(baseCfg);
    render(<SettingsRoutingPage />);
    await waitFor(() => screen.getByText("writer"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(setSpy).toHaveBeenCalledTimes(1));
    const saved = setSpy.mock.calls[0]![0] as RouterConfig;
    expect(saved.schemaVersion).toBe(2);
  });

  it("preserves an existing prose lock and mixing override when primary classes match", async () => {
    const cfg: RouterConfig = {
      ...baseCfg,
      proseModelClass: "sonnet",
      allowStyleClassMixing: true,
      agents: {
        writer: {
          models: [
            {
              id: "writer-primary",
              provider: "anthropic",
              model: "claude-opus-4-7",
              primary: true,
              tags: [],
              temperature: 0.8,
            },
            {
              id: "writer-climax",
              provider: "anthropic",
              model: "claude-sonnet-4",
              primary: false,
              tags: ["climax"],
              temperature: 0.7,
            },
          ],
        },
        reviser: agent("claude-opus-4-7", 0.8),
      },
    };
    const { setSpy } = stubWindow(cfg);

    render(<SettingsRoutingPage />);
    await waitFor(() => screen.getByText("writer"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(setSpy).toHaveBeenCalledTimes(1));
    const saved = setSpy.mock.calls[0]![0] as RouterConfig;
    expect(saved.proseModelClass).toBe("sonnet");
    expect(saved.allowStyleClassMixing).toBe(true);
  });

  it("opens allowStyleClassMixing without clearing proseModelClass when primary classes differ", async () => {
    const cfg: RouterConfig = {
      ...baseCfg,
      proseModelClass: "sonnet",
      allowStyleClassMixing: false,
      agents: {
        writer: agent("claude-opus-4-7", 0.8),
        reviser: agent("claude-sonnet-4", 0.7),
      },
    };
    const { setSpy } = stubWindow(cfg);

    render(<SettingsRoutingPage />);
    await waitFor(() => screen.getByText("writer"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => expect(setSpy).toHaveBeenCalledTimes(1));
    const saved = setSpy.mock.calls[0]![0] as RouterConfig;
    expect(saved.proseModelClass).toBe("sonnet");
    expect(saved.allowStyleClassMixing).toBe(true);
  });
});
