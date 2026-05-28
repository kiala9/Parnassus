// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { ComposerRoutingChip } from "./ComposerRoutingChip";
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

function stubWindow(cfg: RouterConfig) {
  (globalThis.window as any).muses = {
    routing: {
      get: vi.fn(async () => cfg),
      set: vi.fn(),
      onUpdated: vi.fn(() => () => undefined),
    },
  };
}

describe("ComposerRoutingChip", () => {
  it("renders 'all defaults' when no overrides", async () => {
    stubWindow({
      defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
      routes: [],
      allowStyleClassMixing: false,
    });
    render(<ComposerRoutingChip onOpenSettings={() => undefined} />);
    await waitFor(() =>
      expect(screen.getByText(/routing: all defaults/)).toBeInTheDocument(),
    );
  });

  it("renders the first 2 non-default agents and 'N more'", async () => {
    stubWindow({
      defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
      routes: [
        { agent: "writer", model: "claude-opus-4-7", provider: "anthropic", temperature: 0.8 },
        { agent: "auditor", model: "claude-haiku-4", provider: "anthropic", temperature: 0.3 },
        { agent: "planner", model: "claude-haiku-4", provider: "anthropic", temperature: 0.3 },
      ],
      allowStyleClassMixing: false,
    });
    render(<ComposerRoutingChip onOpenSettings={() => undefined} />);
    await waitFor(() =>
      expect(screen.getByText(/writer→opus/)).toBeInTheDocument(),
    );
    expect(screen.getByText(/auditor→mini/)).toBeInTheDocument();
    expect(screen.getByText(/1 more/)).toBeInTheDocument();
  });

  it("opens popover on click and exposes Settings link", async () => {
    stubWindow({
      defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
      routes: [],
      allowStyleClassMixing: false,
    });
    const open = vi.fn();
    render(<ComposerRoutingChip onOpenSettings={open} />);
    await waitFor(() => screen.getByText(/routing/));
    fireEvent.click(screen.getByRole("button", { name: /routing/ }));
    fireEvent.click(screen.getByText(/Manage in Settings/));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("requests pipeline close when its popover opens", async () => {
    stubWindow({
      defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
      routes: [],
      allowStyleClassMixing: false,
    });
    const onClosePipeline = vi.fn();
    render(
      <ComposerRoutingChip
        onOpenSettings={() => undefined}
        isPipelineOpen={false}
        onClosePipeline={onClosePipeline}
      />,
    );
    await waitFor(() => screen.getByText(/routing/));
    // open
    fireEvent.click(screen.getByRole("button", { name: /routing/ }));
    expect(onClosePipeline).toHaveBeenCalledTimes(1);
    // closing again must NOT request another pipeline close
    fireEvent.click(screen.getByRole("button", { name: /routing/ }));
    expect(onClosePipeline).toHaveBeenCalledTimes(1);
  });

  it("closes its popover when the pipeline drawer opens", async () => {
    stubWindow({
      defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
      routes: [],
      allowStyleClassMixing: false,
    });
    const { rerender } = render(
      <ComposerRoutingChip onOpenSettings={() => undefined} isPipelineOpen={false} />,
    );
    await waitFor(() => screen.getByText(/routing/));
    fireEvent.click(screen.getByRole("button", { name: /routing/ }));
    expect(screen.getByText(/Manage in Settings/)).toBeInTheDocument();
    // pipeline drawer opens -> chip popover must close
    rerender(
      <ComposerRoutingChip onOpenSettings={() => undefined} isPipelineOpen={true} />,
    );
    await waitFor(() =>
      expect(screen.queryByText(/Manage in Settings/)).not.toBeInTheDocument(),
    );
  });
});
