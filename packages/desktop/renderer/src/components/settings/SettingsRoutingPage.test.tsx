// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, within, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { SettingsRoutingPage } from "./SettingsRoutingPage";
import type { RouterConfig } from "@muses/writing-contracts";

afterEach(() => cleanup());

// Mock the providers hook (same pattern as the prior transitional test) so we
// don't depend on its internal IPC wiring. Slugs are chosen to be present in
// the model-class map (model-classes.ts) so the prose-class lock test is real.
vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({ profiles: [
    { id: 'anthropic', label: 'Anthropic', isEnabled: true, models: [
      { slug: 'claude-opus-4-7', name: 'Claude Opus 4.7', enabled: true, capabilities: [] },
      { slug: 'claude-sonnet-4', name: 'Claude Sonnet 4', enabled: true, capabilities: [] },
    ] },
  ] }),
}))

// Avoid real .svg asset imports in jsdom; tests assert on text, not the glyph.
vi.mock('../../utils/model-icon', () => ({
  resolveModelIcon: () => undefined,
  cdnModelIconUrl: () => undefined,
  isMonochromeModelIcon: () => false,
}))

const v2: RouterConfig = {
  schemaVersion: 2,
  defaults: { provider: "anthropic", model: "claude-sonnet-4", temperature: 0.7 },
  allowStyleClassMixing: false,
  agents: {
    writer: {
      models: [
        { id: "w1", provider: "anthropic", model: "claude-opus-4-7", primary: true, tags: ["climax"], temperature: 0.8 },
        { id: "w2", provider: "anthropic", model: "claude-sonnet-4", primary: false, tags: ["filler"], temperature: 1 },
      ],
    },
    auditor: { models: [] },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis.window as any).muses = {
    routing: {
      get: vi.fn(async () => structuredClone(v2)),
      set: vi.fn(async () => ({ ok: true })),
      onUpdated: vi.fn(() => () => undefined),
    },
  };
});

describe("SettingsRoutingPage (muse-card read path)", () => {
  it("renders one card per routable agent (8), each muse name shown", async () => {
    render(<SettingsRoutingPage />);
    expect(await screen.findByText("厄拉托")).toBeInTheDocument();
    for (const muse of ["卡利俄佩", "波吕许谟尼亚", "克利俄", "墨尔波墨涅", "忒耳普西科瑞", "欧忒耳佩", "乌拉尼亚"]) {
      expect(screen.getByText(muse)).toBeInTheDocument();
    }
    // 塔利亚 (composer) is no longer a routable card.
    expect(screen.queryByText("塔利亚")).toBeNull();
  });

  it("technical agents with empty muse show agent key as card header", async () => {
    render(<SettingsRoutingPage />);
    expect(await screen.findByText("marker")).toBeInTheDocument();
    expect(screen.getByText("foundation-reviewer")).toBeInTheDocument();
  });

  it("no agents carry the 待设计部确认 marker (planner + consolidator promoted)", async () => {
    render(<SettingsRoutingPage />);
    await screen.findByText("厄拉托");
    expect(screen.queryAllByText("待设计部确认")).toHaveLength(0);
  });

  it("writer card shows primary model first and resolves its display name", async () => {
    render(<SettingsRoutingPage />);
    const card = (await screen.findByText("厄拉托")).closest(".rt-card")!;
    const names = within(card as HTMLElement).getAllByText(/Claude (Opus|Sonnet)/);
    expect(names[0]!.textContent).toContain("Claude Opus 4.7");
  });

  it("empty agent shows the empty state", async () => {
    render(<SettingsRoutingPage />);
    const card = (await screen.findByText("忒耳普西科瑞")).closest(".rt-card")!;
    expect(within(card as HTMLElement).getByText("尚未配置模型")).toBeInTheDocument();
  });

  it("shows 回退默认 badge on an agent with models but no primary; not on one with a primary", async () => {
    const cfg = structuredClone(v2);
    cfg.agents.architect = { models: [
      { id: "a1", provider: "anthropic", model: "claude-sonnet-4", primary: false, tags: ["climax"], temperature: 0.7 },
    ] };
    (window as any).muses.routing.get = vi.fn(async () => cfg);
    render(<SettingsRoutingPage />);
    const arch = (await screen.findByText("卡利俄佩")).closest(".rt-card")!; // architect: models, no primary
    expect(within(arch as HTMLElement).getByText("回退默认")).toBeInTheDocument();
    const writer = screen.getByText("厄拉托").closest(".rt-card")!; // has a primary
    expect(within(writer as HTMLElement).queryByText("回退默认")).toBeNull();
  });
});

describe("SettingsRoutingPage (edit + persist)", () => {
  it("editing a model and saving persists immediately via routing.set, enforcing single primary", async () => {
    render(<SettingsRoutingPage />);
    const card = (await screen.findByText("厄拉托")).closest(".rt-card")!;
    fireEvent.click(within(card as HTMLElement).getByText("Claude Sonnet 4").closest("button")!);
    fireEvent.click(screen.getByLabelText("设为主要模型"));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect((window as any).muses.routing.set).toHaveBeenCalled());
    const saved = (window as any).muses.routing.set.mock.calls.at(-1)![0] as RouterConfig;
    const primaries = saved.agents.writer!.models.filter((m) => m.primary);
    expect(primaries).toHaveLength(1);
    expect(primaries[0]!.model).toBe("claude-sonnet-4");
  });

  it("safe-save opens allowStyleClassMixing when writer/reviser primaries differ in class", async () => {
    render(<SettingsRoutingPage />);
    const card = (await screen.findByText("厄拉托")).closest(".rt-card")!;
    fireEvent.click(within(card as HTMLElement).getByText("Claude Opus 4.7").closest("button")!);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect((window as any).muses.routing.set).toHaveBeenCalled());
    const saved = (window as any).muses.routing.set.mock.calls.at(-1)![0] as RouterConfig;
    // writer primary = opus (claude-opus-4-7); reviser has no models → defaults
    // (claude-sonnet-4 = sonnet) → classes differ → mixing opens. Never force-locks.
    expect(saved.allowStyleClassMixing).toBe(true);
  });

  it("deleting a model removes it and persists", async () => {
    render(<SettingsRoutingPage />);
    const card = (await screen.findByText("厄拉托")).closest(".rt-card")!;
    fireEvent.click(within(card as HTMLElement).getByText("Claude Sonnet 4").closest("button")!);
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect((window as any).muses.routing.set).toHaveBeenCalled());
    const saved = (window as any).muses.routing.set.mock.calls.at(-1)![0] as RouterConfig;
    expect(saved.agents.writer!.models.find((m) => m.id === "w2")).toBeUndefined();
  });
});
