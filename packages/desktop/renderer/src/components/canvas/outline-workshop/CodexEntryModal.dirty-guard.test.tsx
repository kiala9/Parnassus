// @vitest-environment jsdom
// CodexEntryModal.dirty-guard.test.tsx
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import type { CodexEntry } from "@muses/writing-contracts";
import { CodexEntryModal } from "./CodexEntryModal.js";
import { clearWorkshopDirtyGuardForTesting } from "./workshop-dirty-registry.js";

const charEntry: CodexEntry = {
  id: "codex:character:lin", kind: "character", name: "林", version: 1,
  aliases: [], tags: [], status: "active", links: [], source: "manual",
  legacyKeys: ["characters/lin"], createdAt: "t", updatedAt: "t",
  data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
};

beforeEach(() => {
  (globalThis as any).window.muses = { codex: {
    list: vi.fn().mockResolvedValue([]),
    upsert: vi.fn().mockResolvedValue(charEntry),
    onChange: vi.fn().mockReturnValue(() => {}),
  } };
});
afterEach(() => {
  clearWorkshopDirtyGuardForTesting();
  cleanup();
});

describe("CodexEntryModal dirty guard (HR6)", () => {
  it("aborts close when the dirty guard declines", async () => {
    const onClose = vi.fn();
    render(<CodexEntryModal bookId="b" entry={charEntry} onClose={onClose} />);
    fireEvent.change(screen.getByRole("textbox", { name: "名称" }), { target: { value: "dirty" } });
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: /关闭|close|取消/i }));
    await waitFor(() => expect(onClose).not.toHaveBeenCalled());
  });

  it("closes when the dirty guard accepts", async () => {
    const onClose = vi.fn();
    render(<CodexEntryModal bookId="b" entry={charEntry} onClose={onClose} />);
    fireEvent.change(screen.getByRole("textbox", { name: "名称" }), { target: { value: "dirty" } });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: /关闭|close|取消/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
