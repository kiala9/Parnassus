// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ArchitectCodexEntriesSchema,
  type ArchitectCodexEntries,
} from "@muses/writing-contracts";
import {
  ArchitectCodexDraftPanel,
  assertArchitectCodexEntries,
  parseArchitectCodexEntries,
} from "./ArchitectCodexDraftPanel.js";

const characterData = {
  role: "protagonist" as const,
  knownInfo: ["已知"],
  unknownInfo: [] as string[],
  behavioralConstraints: [] as string[],
  motivation: { surface: "表层", hidden: "里层" },
  weaknesses: [] as string[],
  blindSpots: [] as string[],
  quirkAllowlist: [] as string[],
  signatureTics: [] as string[],
  voice: {
    forbiddenWords: [] as string[],
    catchphrases: [] as string[],
    sentenceLength: "medium" as const,
    formalityLevel: 3 as const,
  },
  growthArc: {
    initialFlaw: "flaw",
    currentStage: "stage",
    milestoneChapters: [] as number[],
  },
};

const entries = ArchitectCodexEntriesSchema.parse([
  {
    id: "codex:character:shen",
    name: "沈白",
    kind: "character",
    data: characterData,
  },
  {
    id: "codex:world_rule:ceiling",
    name: "战力天花板",
    kind: "world_rule",
    data: {
      ruleType: "power_ceiling",
      scope: "universal",
      constraints: ["不可破"],
      forbiddenAbilities: [],
      raw: "凡人不可飞升",
    },
  },
  {
    id: "codex:cheat:system",
    name: "测谎系统",
    kind: "cheat",
    data: {
      cheatType: "system",
      maxLevel: 5,
      abilities: ["测谎"],
      usageConstraints: [],
      sideEffects: [],
    },
  },
  {
    id: "codex:glossary:ling",
    name: "灵",
    kind: "glossary",
    data: { fields: { 灵: "气" } },
  },
  {
    id: "codex:secret:ash",
    name: "灰烬真凶",
    kind: "secret",
    data: {
      text: "真凶是内应",
      secretKind: "culprit",
      status: "hidden",
      clues: [],
      authorApproved: false,
    },
  },
]);

afterEach(() => cleanup());

describe("parseArchitectCodexEntries", () => {
  it("accepts valid architect kinds", () => {
    const parsed = parseArchitectCodexEntries(entries);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.entries).toHaveLength(5);
  });

  it("rejects hook kind rather than silently dropping it", () => {
    const mixed = [
      ...entries,
      {
        id: "codex:hook:h1",
        name: "伏笔",
        kind: "hook",
        data: { description: "x", startChapter: 0 },
      },
    ];
    const parsed = parseArchitectCodexEntries(mixed);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error.length).toBeGreaterThan(0);
    }
    expect(() => assertArchitectCodexEntries(mixed)).toThrow(/rejected/i);
  });

  it("rejects unknown kind rather than silently dropping it", () => {
    const mixed = [
      {
        id: "codex:weird:1",
        name: "怪",
        kind: "totally_unknown",
        data: {},
      },
    ];
    const parsed = parseArchitectCodexEntries(mixed);
    expect(parsed.ok).toBe(false);
  });
});

describe("ArchitectCodexDraftPanel", () => {
  it("lists architect kinds and supports selection", () => {
    const onSelect = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId={null}
        onSelect={onSelect}
        onChange={() => {}}
      />,
    );

    expect(screen.getByTestId("architect-codex-draft-panel")).toHaveAttribute(
      "data-valid",
      "true",
    );
    expect(screen.getByTestId("acd-row-codex:character:shen")).toBeInTheDocument();
    expect(screen.getByTestId("acd-row-codex:secret:ash")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("acd-row-codex:glossary:ling"));
    expect(onSelect).toHaveBeenCalledWith("codex:glossary:ling");
  });

  it("shows fail-closed invalid state for hook input (does not disappear)", () => {
    const mixed = [
      ...entries,
      {
        id: "codex:hook:h1",
        name: "不该静默消失",
        kind: "hook",
        data: { description: "x", type: "mystery", startChapter: 1 },
      },
    ];

    render(
      <ArchitectCodexDraftPanel
        entries={mixed}
        selectedId={null}
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );

    const panel = screen.getByTestId("architect-codex-draft-panel");
    expect(panel).toHaveAttribute("data-valid", "false");
    expect(panel).toHaveAttribute("data-save-blocked", "true");
    expect(screen.getByTestId("acd-invalid-state")).toBeInTheDocument();
    expect(screen.getByText(/保存已阻断/)).toBeInTheDocument();
    // Must not pretend the list is fine without the hook.
    expect(screen.queryByTestId("acd-row-codex:character:shen")).not.toBeInTheDocument();
  });

  it("dispatches CharacterForm edits while preserving identity envelope", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );

    expect(screen.getByTestId("acd-kind-badge")).toHaveTextContent("character");
    fireEvent.click(screen.getByRole("radio", { name: "反派" }));

    expect(onChange).toHaveBeenCalled();
    const next = onChange.mock.calls[0]![0] as ArchitectCodexEntries;
    const shen = next.find((e) => e.id === "codex:character:shen")!;
    expect(shen.id).toBe("codex:character:shen");
    expect(shen.kind).toBe("character");
    expect(shen.name).toBe("沈白");
    expect(shen.kind === "character" && shen.data.role).toBe("antagonist");
  });

  it("dispatches WorldRuleForm edits", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:world_rule:ceiling"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );

    fireEvent.change(screen.getByLabelText("规则类型"), {
      target: { value: "prohibition" },
    });
    const next = onChange.mock.calls[0]![0] as ArchitectCodexEntries;
    const entry = next.find((e) => e.id === "codex:world_rule:ceiling")!;
    expect(entry.kind).toBe("world_rule");
    expect(entry.kind === "world_rule" && entry.data.ruleType).toBe("prohibition");
    expect(entry.name).toBe("战力天花板");
  });

  it("dispatches CheatForm edits", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:cheat:system"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );

    fireEvent.change(screen.getByTestId("cheat-type-select"), {
      target: { value: "innate" },
    });
    const next = onChange.mock.calls[0]![0] as ArchitectCodexEntries;
    const entry = next.find((e) => e.id === "codex:cheat:system")!;
    expect(entry.kind === "cheat" && entry.data.cheatType).toBe("innate");
    expect(entry.id).toBe("codex:cheat:system");
  });

  it("dispatches GlossaryForm edits", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:glossary:ling"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );

    fireEvent.change(screen.getByLabelText("灵 值"), {
      target: { value: "灵气" },
    });
    const next = onChange.mock.calls[0]![0] as ArchitectCodexEntries;
    const entry = next.find((e) => e.id === "codex:glossary:ling")!;
    expect(entry.kind === "glossary" && entry.data.fields["灵"]).toBe("灵气");
    expect(entry.name).toBe("灵");
  });

  it("dispatches SecretDraftForm and enforces approval guard", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:secret:ash"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );

    expect(screen.getByTestId("secret-author-approved")).toBeDisabled();
    fireEvent.change(screen.getByTestId("secret-reveal-schedule"), {
      target: { value: "第 80 章揭晓" },
    });
    const withSchedule = onChange.mock.calls[0]![0] as ArchitectCodexEntries;
    const secret = withSchedule.find((e) => e.id === "codex:secret:ash")!;
    expect(secret.kind === "secret" && secret.data.revealSchedule).toBe("第 80 章揭晓");
    expect(secret.id).toBe("codex:secret:ash");
    expect(secret.name).toBe("灰烬真凶");
  });

  it("name edit preserves id and kind", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByTestId("acd-name-input"), {
      target: { value: "沈白改名" },
    });
    const next = onChange.mock.calls[0]![0] as ArchitectCodexEntries;
    const shen = next.find((e) => e.id === "codex:character:shen")!;
    expect(shen.name).toBe("沈白改名");
    expect(shen.kind).toBe("character");
    expect(shen.id).toBe("codex:character:shen");
  });

  it("tolerates blank local name without emitting invalid entries", () => {
    const onChange = vi.fn();
    const onLocal = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={onChange}
        onLocalEditorStateChange={onLocal}
      />,
    );
    // Initial clean state
    expect(onLocal).toHaveBeenCalledWith({
      unpersisted: false,
      serializable: true,
    });
    onLocal.mockClear();

    fireEvent.change(screen.getByTestId("acd-name-input"), {
      target: { value: "" },
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("acd-name-validation")).toHaveAttribute(
      "data-ok",
      "false",
    );
    expect(onLocal).toHaveBeenCalledWith({
      unpersisted: true,
      serializable: false,
    });
    onLocal.mockClear();

    fireEvent.change(screen.getByTestId("acd-name-input"), {
      target: { value: "沈白恢复" },
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0]![0] as ArchitectCodexEntries;
    expect(ArchitectCodexEntriesSchema.safeParse(next).success).toBe(true);
    expect(next.find((e) => e.id === "codex:character:shen")!.name).toBe(
      "沈白恢复",
    );
    expect(onLocal).toHaveBeenCalledWith({
      unpersisted: false,
      serializable: true,
    });
  });

  it("onLocalEditorStateChange resets on selection change and locked", () => {
    const onLocal = vi.fn();
    const { rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        onLocalEditorStateChange={onLocal}
      />,
    );

    fireEvent.change(screen.getByTestId("acd-name-input"), {
      target: { value: "" },
    });
    expect(onLocal).toHaveBeenCalledWith({
      unpersisted: true,
      serializable: false,
    });
    onLocal.mockClear();

    // Selection reset clears local draft gate
    rerender(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:glossary:ling"
        onSelect={() => {}}
        onChange={() => {}}
        onLocalEditorStateChange={onLocal}
      />,
    );
    expect(onLocal).toHaveBeenCalledWith({
      unpersisted: false,
      serializable: true,
    });
    onLocal.mockClear();

    fireEvent.change(screen.getByTestId("acd-name-input"), {
      target: { value: "" },
    });
    expect(onLocal).toHaveBeenCalledWith({
      unpersisted: true,
      serializable: false,
    });
    onLocal.mockClear();

    // Locked clears gate even if local was blank
    rerender(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:glossary:ling"
        onSelect={() => {}}
        onChange={() => {}}
        onLocalEditorStateChange={onLocal}
        readOnly
      />,
    );
    expect(onLocal).toHaveBeenCalledWith({
      unpersisted: false,
      serializable: true,
    });

    // No effect churn: identical state not re-notified
    const callsAfterLock = onLocal.mock.calls.length;
    rerender(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:glossary:ling"
        onSelect={() => {}}
        onChange={() => {}}
        onLocalEditorStateChange={onLocal}
        readOnly
      />,
    );
    expect(onLocal.mock.calls.length).toBe(callsAfterLock);
  });

  it("exposes behavioralConstraints editor for character entries", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("acd-behavioral-constraints")).toBeInTheDocument();
    expect(screen.getByText("behavioralConstraints")).toBeInTheDocument();
    // Detail is scoped for CodexDetail.css
    expect(
      document.querySelector(".acd-detail.codex-detail-panel"),
    ).toBeTruthy();
  });

  it("readOnly locks name/forms and never fires onChange", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={onChange}
        readOnly
      />,
    );

    expect(screen.getByTestId("architect-codex-draft-panel")).toHaveAttribute(
      "data-readonly",
      "true",
    );
    expect(screen.getByTestId("acd-name-input")).toBeDisabled();
    expect(screen.getByTestId("acd-detail-fieldset")).toBeDisabled();

    fireEvent.change(screen.getByTestId("acd-name-input"), {
      target: { value: "只读不改" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "反派" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("readOnly SecretDraftForm path never fires onChange", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:secret:ash"
        onSelect={() => {}}
        onChange={onChange}
        readOnly
      />,
    );
    fireEvent.change(screen.getByTestId("secret-reveal-schedule"), {
      target: { value: "第 99 章" },
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("CSS layout uses draft-viewer container bands 519/520/759/760 (not viewport)", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const cssPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "codex-draft-panel.css",
    );
    const cssText = readFileSync(cssPath, "utf8");

    // Standard draft-viewer container contract bands
    expect(cssText).toContain("@container draft-viewer (max-width: 519px)");
    expect(cssText).toContain(
      "@container draft-viewer (min-width: 520px) and (max-width: 759px)",
    );
    expect(cssText).toContain("@container draft-viewer (min-width: 760px)");

    // Default + narrow bands: single column
    expect(cssText).toMatch(
      /\.architect-codex-draft-panel\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s,
    );

    // Wide (>=760cqi): list | detail two columns
    expect(cssText).toMatch(
      /@container\s+draft-viewer\s*\(\s*min-width:\s*760px\s*\)\s*\{[\s\S]*?grid-template-columns:\s*minmax\(180px,\s*240px\)\s+minmax\(0,\s*1fr\)/,
    );

    // Must not use viewport media for the layout switch
    expect(cssText).not.toMatch(/@media\s*\(\s*min-width:\s*760px\s*\)/);
    expect(cssText).not.toMatch(/@media\s*\(\s*max-width:\s*759px\s*\)/);
    expect(cssText).not.toMatch(/@media\s*\(\s*max-width:\s*519px\s*\)/);
    expect(cssText).not.toMatch(/@media\s*\(\s*min-width:\s*520px\s*\)/);

    // No nested scroll owners on panel/list/detail
    expect(cssText).not.toMatch(
      /\.(architect-codex-draft-panel|acd-list|acd-detail)\s*\{[^}]*overflow\s*:\s*(auto|scroll)/s,
    );
  });

  it("locates entryId+field hosts and applies is-semantic-target", () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId={null}
        onSelect={onSelect}
        onChange={() => {}}
        semanticHighlight={{
          entryId: "codex:character:shen",
          field: "name",
          nonce: 1,
        }}
      />,
    );
    expect(onSelect).toHaveBeenCalledWith("codex:character:shen");

    rerender(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={onSelect}
        onChange={() => {}}
        semanticHighlight={{
          entryId: "codex:character:shen",
          field: "name",
          nonce: 1,
        }}
      />,
    );

    const nameHost = screen.getByTestId("acd-name-input");
    expect(nameHost).toHaveAttribute("data-semantic-field", "name");
    expect(nameHost).toHaveClass("is-semantic-target");
    expect(screen.getByTestId("acd-detail-fieldset")).toHaveAttribute(
      "data-codex-entry-id",
      "codex:character:shen",
    );
    // data.role now lives on the real 定位 .field wrapper, not a hidden span.
    const roleHost = document.querySelector(
      '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="data.role"]',
    );
    expect(roleHost).not.toBeNull();
    expect(roleHost).toHaveClass("field");
    expect(roleHost!.closest('[aria-hidden="true"]')).toBeNull();
  });
});

describe("ArchitectCodexDraftPanel visible semantic fields", () => {
  const entriesWithMeta = ArchitectCodexEntriesSchema.parse([
    {
      id: "codex:character:shen",
      name: "沈白",
      kind: "character",
      description: "外冷内热的仵作",
      notes: "第三章揭示身世",
      data: characterData,
    },
  ]);

  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it("renders description/notes as real editable controls and emits top-level patches", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entriesWithMeta}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );

    const description = screen.getByTestId("acd-description-input");
    const notes = screen.getByTestId("acd-notes-input");
    expect(description).toHaveValue("外冷内热的仵作");
    expect(notes).toHaveValue("第三章揭示身世");

    fireEvent.change(description, { target: { value: "新描述" } });
    let next = onChange.mock.calls.at(-1)![0] as ArchitectCodexEntries;
    let shen = next.find((e) => e.id === "codex:character:shen")!;
    expect(shen.description).toBe("新描述");
    expect(shen.notes).toBe("第三章揭示身世");
    expect(shen.name).toBe("沈白");
    expect(shen.kind).toBe("character");

    // Controlled flow: props unchanged, so the second patch lands on the
    // original envelope — notes updates, description stays canonical.
    fireEvent.change(notes, { target: { value: "新备注" } });
    next = onChange.mock.calls.at(-1)![0] as ArchitectCodexEntries;
    shen = next.find((e) => e.id === "codex:character:shen")!;
    expect(shen.notes).toBe("新备注");
    expect(shen.description).toBe("外冷内热的仵作");
    expect(ArchitectCodexEntriesSchema.safeParse(next).success).toBe(true);
  });

  it("locks description/notes under readOnly and never fires onChange", () => {
    const onChange = vi.fn();
    render(
      <ArchitectCodexDraftPanel
        entries={entriesWithMeta}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={onChange}
        readOnly
      />,
    );

    expect(screen.getByTestId("acd-description-input")).toBeDisabled();
    expect(screen.getByTestId("acd-notes-input")).toBeDisabled();
    fireEvent.change(screen.getByTestId("acd-description-input"), {
      target: { value: "只读不改" },
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("exposes every character semantic field on a visible host — hidden host block is gone", () => {
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );

    expect(document.querySelector(".acd-semantic-hosts")).toBeNull();
    const fieldset = screen.getByTestId("acd-detail-fieldset");
    for (const field of [
      "name",
      "description",
      "notes",
      "data.role",
      "data.currentLocation",
      "data.currentState",
      "data.contrastDetail",
      "data.legacyRoleContent",
    ]) {
      const host = fieldset.querySelector(`[data-semantic-field="${field}"]`);
      expect(host, field).not.toBeNull();
      expect(host!.closest('[aria-hidden="true"]'), field).toBeNull();
    }
  });

  it("scrolls the located host into view (nearest; smooth by default)", () => {
    const scrollSpy = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollSpy;

    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        semanticHighlight={{
          entryId: "codex:character:shen",
          field: "data.currentState",
          nonce: 1,
        }}
      />,
    );

    const host = document.querySelector('[data-semantic-field="data.currentState"]');
    expect(host).toHaveClass("is-semantic-target");
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        block: "nearest",
        inline: "nearest",
        behavior: "smooth",
      }),
    );
    expect(scrollSpy.mock.instances[0]).toBe(host);
  });

  it("falls back to auto scroll behavior under prefers-reduced-motion", () => {
    const scrollSpy = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollSpy;
    (window as { matchMedia?: unknown }).matchMedia = vi.fn(
      () => ({ matches: true }) as MediaQueryList,
    );

    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        semanticHighlight={{
          entryId: "codex:character:shen",
          field: "data.contrastDetail",
          nonce: 1,
        }}
      />,
    );

    expect(scrollSpy).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "auto" }),
    );
  });
});

describe("ArchitectCodexDraftPanel semantic highlight nonce", () => {
  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it("does not re-scroll when a new object carries the same entryId+field+nonce", () => {
    const scrollSpy = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollSpy;
    const onSelect = vi.fn();

    const { rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={onSelect}
        onChange={() => {}}
        semanticHighlight={{
          entryId: "codex:character:shen",
          field: "data.currentState",
          nonce: 1,
        }}
      />,
    );
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // Parent rerender creating an inline object with identical primitives.
    rerender(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={onSelect}
        onChange={() => {}}
        semanticHighlight={{
          entryId: "codex:character:shen",
          field: "data.currentState",
          nonce: 1,
        }}
      />,
    );
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });

  it("re-scrolls and re-latches when the nonce increments (repeat click)", () => {
    const scrollSpy = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollSpy;
    const onSelect = vi.fn();

    const { rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={onSelect}
        onChange={() => {}}
        semanticHighlight={{
          entryId: "codex:character:shen",
          field: "data.currentState",
          nonce: 1,
        }}
      />,
    );
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    rerender(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={onSelect}
        onChange={() => {}}
        semanticHighlight={{
          entryId: "codex:character:shen",
          field: "data.currentState",
          nonce: 2,
        }}
      />,
    );
    expect(scrollSpy).toHaveBeenCalledTimes(2);
    expect(
      document.querySelector('[data-semantic-field="data.currentState"]'),
    ).toHaveClass("is-semantic-target");
  });
});
