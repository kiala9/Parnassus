// @vitest-environment jsdom
// CodexTab.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CodexEntry } from "@muses/writing-contracts";
import { CodexTab } from "./CodexTab.js";

function make(kind: CodexEntry["kind"], name: string, data: unknown): CodexEntry {
  return {
    id: `codex:${kind}:${name}`, kind, name, version: 1, aliases: [], tags: [],
    status: "active", links: [], source: "manual", legacyKeys: [],
    createdAt: "t", updatedAt: "t", data,
  } as CodexEntry;
}

beforeEach(() => {
  (globalThis as any).window.muses = {
    codex: {
      list: vi.fn().mockResolvedValue([
        make("character", "林", { role: "protagonist" }),
        make("glossary", "暗影", { fields: {} }),
      ]),
      seed: vi.fn().mockResolvedValue({ seeded: 0 }),
      onChange: vi.fn().mockReturnValue(() => {}),
    },
  };
});

describe("CodexTab", () => {
  it("groups entries by kind", async () => {
    render(<CodexTab bookId="b" />);
    await waitFor(() => expect(screen.getByText("林")).toBeDefined());
    expect(screen.getByText("暗影")).toBeDefined();
    // kind group headers present
    expect(screen.getByText("角色")).toBeDefined();
    expect(screen.getByText("词条")).toBeDefined();
  });

  it("shows an empty state when there are no entries", async () => {
    (window as any).muses.codex.list = vi.fn().mockResolvedValue([]);
    render(<CodexTab bookId="b" />);
    await waitFor(() => expect(screen.getByText(/暂无|empty|空/i)).toBeDefined());
  });

  it("auto-seeds an open book when Codex initially loads empty", async () => {
    const seededEntry = make("character", "自动角色", { role: "protagonist" });
    (window as any).muses.codex.list = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([seededEntry]);
    (window as any).muses.codex.seed = vi.fn().mockResolvedValue({ seeded: 1 });

    render(<CodexTab bookId="b" />);

    await waitFor(() => expect((window as any).muses.codex.seed).toHaveBeenCalledWith("b"));
    await waitFor(() => expect(screen.getByText("自动角色")).toBeDefined());
  });

  it("surfaces seed failure and allows retry for the same book", async () => {
    const seededEntry = make("character", "重试角色", { role: "protagonist" });
    (window as any).muses.codex.list = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([seededEntry]);
    (window as any).muses.codex.seed = vi
      .fn()
      .mockRejectedValueOnce(new Error("seed ipc failed"))
      .mockResolvedValueOnce({ seeded: 1 });

    render(<CodexTab bookId="b" />);

    await waitFor(() => expect(screen.getByText(/Codex 自动初始化失败/)).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    await waitFor(() => expect((window as any).muses.codex.seed).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText("重试角色")).toBeDefined());
  });
});
