// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, within, cleanup } from "@testing-library/react";
import { SettingsRoutingPage } from "./SettingsRoutingPage";
import type { RouterConfig } from "@muses/writing-contracts";

afterEach(() => cleanup());

// Mock the providers hook (same pattern as the prior transitional test) so we
// don't depend on its internal IPC wiring.
vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({ profiles: [
    { id: 'anthropic', label: 'Anthropic', isEnabled: true, models: [
      { slug: 'claude-opus-4-6', name: 'Claude Opus 4.6', enabled: true, capabilities: [] },
      { slug: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', enabled: true, capabilities: [] },
    ] },
  ] }),
}))

// Avoid real .svg asset imports in jsdom; the read-path test asserts on text,
// not the brand glyph (undefined → fallback square).
vi.mock('../../utils/model-icon', () => ({
  resolveModelIcon: () => undefined,
  cdnModelIconUrl: () => undefined,
}))

const v2: RouterConfig = {
  schemaVersion: 2,
  defaults: { provider: "anthropic", model: "claude-sonnet-4-6", temperature: 0.7 },
  allowStyleClassMixing: false,
  agents: {
    writer: {
      models: [
        { id: "w1", provider: "anthropic", model: "claude-opus-4-6", primary: true, tags: ["climax"], temperature: 0.8 },
        { id: "w2", provider: "anthropic", model: "claude-sonnet-4-6", primary: false, tags: ["filler"], temperature: 1 },
      ],
    },
    auditor: { models: [] },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis.window as any).muses = {
    routing: {
      get: vi.fn(async () => v2),
      set: vi.fn(async () => ({ ok: true })),
      onUpdated: vi.fn(() => () => undefined),
    },
  };
});

describe("SettingsRoutingPage (muse-card read path)", () => {
  it("renders one card per routable agent (9), each muse name shown", async () => {
    render(<SettingsRoutingPage />);
    expect(await screen.findByText("厄拉托")).toBeInTheDocument();
    for (const muse of ["卡利俄佩", "波吕许谟尼亚", "克利俄", "墨尔波墨涅", "忒耳普西科瑞", "欧忒耳佩", "塔利亚", "乌拉尼亚"]) {
      expect(screen.getByText(muse)).toBeInTheDocument();
    }
  });

  it("placeholder agents carry the 待设计部确认 marker (3 of them)", async () => {
    render(<SettingsRoutingPage />);
    expect(await screen.findAllByText("待设计部确认")).toHaveLength(3);
  });

  it("writer card shows primary model first and resolves its display name", async () => {
    render(<SettingsRoutingPage />);
    const card = (await screen.findByText("厄拉托")).closest(".rt-card")!;
    const names = within(card as HTMLElement).getAllByText(/Claude (Opus|Sonnet)/);
    expect(names[0]!.textContent).toContain("Claude Opus 4.6");
  });

  it("empty agent shows the empty state", async () => {
    render(<SettingsRoutingPage />);
    const card = (await screen.findByText("忒耳普西科瑞")).closest(".rt-card")!;
    expect(within(card as HTMLElement).getByText("尚未配置模型")).toBeInTheDocument();
  });
});
