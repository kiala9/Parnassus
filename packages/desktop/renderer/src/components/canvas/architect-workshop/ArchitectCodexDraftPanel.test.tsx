// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

function rect(top: number, height: number, width = 600): DOMRect {
  return {
    x: 0,
    y: top,
    width,
    height,
    top,
    right: width,
    bottom: top + height,
    left: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

/** Give jsdom a real independent detail scrollport for semantic-locate tests. */
function installDetailScrollGeometry(
  container: HTMLElement,
  semanticField: string,
): { readonly detail: HTMLElement; readonly host: HTMLElement } {
  const detail = container.querySelector<HTMLElement>(".acd-detail");
  const host = container.querySelector<HTMLElement>(
    `[data-semantic-field="${semanticField}"]`,
  );
  if (!detail || !host) throw new Error(`missing Codex detail target: ${semanticField}`);
  Object.defineProperties(detail, {
    clientHeight: { configurable: true, value: 200 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, writable: true, value: 0 },
  });
  vi.spyOn(detail, "getBoundingClientRect").mockReturnValue(rect(0, 200));
  vi.spyOn(host, "getBoundingClientRect").mockReturnValue(rect(630, 40));
  return { detail, host };
}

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
    expect(onSelect).toHaveBeenCalledWith("codex:character:shen");

    fireEvent.click(screen.getByTestId("acd-row-codex:glossary:ling"));
    expect(onSelect).toHaveBeenCalledWith("codex:glossary:ling");
  });

  it("renders the approved V2 catalogue/detail workspace and filters the real entries", () => {
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        readOnly
      />,
    );

    const panel = screen.getByTestId("architect-codex-draft-panel");
    expect(panel).toHaveAttribute("data-scroll-contract", "wide-split");
    expect(screen.queryByText(/Codex 草稿 · 5/)).not.toBeInTheDocument();
    expect(screen.getByTestId("acd-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(
      within(screen.getByLabelText("Codex 草稿筛选"))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["全部", "角色", "规则", "金手指", "术语", "秘密"]);
    expect(screen.getByTestId("acd-row-codex:character:shen")).toHaveTextContent("沈白");
    expect(screen.getByText(/主角 · DRAFT/)).toBeInTheDocument();
    expect(screen.getByText("MAJOR")).toBeInTheDocument();
    expect(screen.getByTestId("acd-entry-id")).toHaveTextContent("codex:character:shen");
    expect(screen.getByTestId("acd-facts")).toHaveTextContent("基本信息");
    expect(screen.getByTestId("acd-facts")).toHaveTextContent("角色定位");

    fireEvent.click(screen.getByTestId("acd-filter-world-rule"));
    expect(screen.getByTestId("acd-filter-world-rule")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("acd-row-codex:character:shen")).not.toBeInTheDocument();
    expect(screen.getByTestId("acd-row-codex:world_rule:ceiling")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("acd-filter-secret"));
    expect(screen.getByTestId("acd-filter-secret")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("acd-row-codex:world_rule:ceiling")).not.toBeInTheDocument();
    expect(screen.getByTestId("acd-row-codex:secret:ash")).toBeInTheDocument();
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

    expect(screen.getByTestId("acd-kind-badge")).toHaveTextContent("CHARACTER");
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

  it("shows the entry id in the facts column and places description/notes after character data", () => {
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );

    const entryId = screen.getByTestId("acd-entry-id");
    expect(entryId).toHaveClass("acd-entry-id-value");
    expect(entryId).toHaveTextContent("codex:character:shen");
    expect(entryId.closest(".acd-facts")).not.toBeNull();

    const constraints = screen.getByTestId("acd-behavioral-constraints");
    const metadata = screen.getByTestId("acd-top-level-fields");
    expect(
      constraints.compareDocumentPosition(metadata) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("readOnly renders the structured character board and never fires onChange", () => {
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
    expect(screen.getByTestId("architect-codex-draft-panel")).toHaveAttribute(
      "data-mode",
      "view",
    );
    expect(screen.getByTestId("acd-name-output")).toHaveTextContent("沈白");
    expect(screen.queryByTestId("acd-name-input")).not.toBeInTheDocument();
    expect(screen.getByTestId("acd-detail-fieldset")).toBeDisabled();
    expect(screen.getByText("叙事锚点")).toBeInTheDocument();
    expect(document.querySelector(".acd-current-state")).toBeInTheDocument();
    expect(document.querySelector(".acd-growth-current-state")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("aligns both motivation columns and uses canonical currentState in the growth summary", async () => {
    const selected = entries[0]!;
    if (selected.kind !== "character") throw new Error("expected character fixture");
    const alignedEntries = ArchitectCodexEntriesSchema.parse([
      {
        ...selected,
        data: {
          ...selected.data,
          currentState: "顶部唯一状态",
          motivation: {
            surface: "表层动机内容",
            hidden: "隐藏动机内容",
          },
          growthArc: {
            ...selected.data.growthArc,
            currentStage: "不应继续显示的旧阶段",
          },
        },
      },
    ]);
    render(
      <ArchitectCodexDraftPanel
        entries={alignedEntries}
        selectedId={selected.id}
        onSelect={() => {}}
        onChange={() => {}}
        readOnly
      />,
    );

    const motivationGrid = document.querySelector(".acd-motivation-grid");
    expect(motivationGrid).not.toBeNull();
    expect(motivationGrid!.querySelectorAll(".acd-read-prose")).toHaveLength(2);
    expect(within(motivationGrid as HTMLElement).getByText("表层动机内容")).toBeInTheDocument();
    expect(within(motivationGrid as HTMLElement).getByText("隐藏动机内容")).toBeInTheDocument();

    const growth = document.querySelector(".acd-growth-current-state");
    expect(growth).toHaveClass("acd-current-state");
    expect(growth).toHaveClass("acd-read-field");
    expect(within(growth as HTMLElement).getByText("当前状态")).toBeInTheDocument();
    expect(growth).toHaveTextContent("顶部唯一状态");
    expect(growth).not.toHaveTextContent("不应继续显示的旧阶段");

    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "codex-draft-panel.css"),
      "utf8",
    );
    expect(css).toMatch(
      /\.acd-motivation-grid\s*>\s*\.acd-read-prose\s*\{[^}]*margin-top:\s*12px[^}]*padding-top:\s*12px[^}]*border-top:\s*1px solid var\(--border-subtle\)/s,
    );
  });

  it("locked name marker requires matching entryId (foreign name marker ignored)", () => {
    const foreignCard = <div data-testid="foreign-name-marker">foreign</div>;
    const ownCard = <div data-testid="own-name-marker">own</div>;
    const { rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        readOnly
        markerPresentation={{
          entryId: "codex:character:other",
          field: "name",
          issueId: "issue-foreign",
          card: foreignCard,
        }}
      />,
    );
    const nameOut = screen.getByTestId("acd-name-output");
    expect(nameOut).not.toHaveClass("is-semantic-target");
    expect(nameOut).not.toHaveAttribute("data-marker-issue-id");
    expect(screen.queryByTestId("foreign-name-marker")).not.toBeInTheDocument();

    rerender(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        readOnly
        markerPresentation={{
          entryId: "codex:character:shen",
          field: "name",
          issueId: "issue-own",
          card: ownCard,
        }}
      />,
    );
    const nameOwn = screen.getByTestId("acd-name-output");
    expect(nameOwn).toHaveClass("is-semantic-target");
    expect(nameOwn).toHaveAttribute("data-marker-issue-id", "issue-own");
    expect(screen.getByTestId("own-name-marker")).toBeInTheDocument();
  });

  it("keeps the real name marker card attached in edit mode", () => {
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        markerPresentation={{
          entryId: "codex:character:shen",
          field: "name",
          issueId: "issue-edit-name",
          card: <div data-testid="edit-name-marker">edit marker</div>,
        }}
      />,
    );

    const input = screen.getByTestId("acd-name-input");
    expect(input).toHaveAttribute("data-semantic-field", "name");
    const host = input.closest<HTMLElement>(".acd-entry-name");
    if (!host) throw new Error("expected editable name marker host");
    expect(host).toHaveClass("acd-read-field-marker");
    expect(host).toHaveAttribute("data-marker-issue-id", "issue-edit-name");
    expect(within(host).getByTestId("edit-name-marker")).toBeInTheDocument();
  });

  it("readOnly character board hosts every CODEX_CHARACTER_SEMANTIC_FIELDS target", () => {
    // Contract: marker/reviser may only target these scalars — each needs a
    // visible host. Array fields must not invent data-semantic-field markers.
    const required = [
      "name",
      "description",
      "notes",
      "data.role",
      "data.currentLocation",
      "data.currentState",
      "data.contrastDetail",
      "data.legacyRoleContent",
    ] as const;
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        readOnly
      />,
    );
    const detail = screen.getByTestId("acd-detail-fieldset");
    for (const field of required) {
      expect(
        detail.querySelector(`[data-semantic-field="${field}"]`),
      ).not.toBeNull();
    }
    expect(
      detail.querySelector('[data-semantic-field="data.behavioralConstraints"]'),
    ).toBeNull();
  });

  it("readOnly generic entries render a structured definition board", () => {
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
    expect(screen.getByText("定义")).toBeInTheDocument();
    expect(screen.queryByTestId("secret-reveal-schedule")).not.toBeInTheDocument();
    expect(screen.getByText("真凶是内应")).toBeInTheDocument();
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
    const workspaceStart = cssText.indexOf("Codex draft workspace");
    expect(workspaceStart).toBeGreaterThanOrEqual(0);
    const workspaceCss = cssText.slice(workspaceStart);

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

    // Wide (>=760cqi): catalogue ledger | open document proportions.
    expect(workspaceCss).toMatch(
      /@container\s+draft-viewer\s*\(\s*min-width:\s*760px\s*\)\s*\{[\s\S]*?grid-template-columns:\s*minmax\(210px,\s*27%\)\s+minmax\(0,\s*1fr\)/,
    );

    // Must not use viewport media for the layout switch
    expect(cssText).not.toMatch(/@media\s*\(\s*min-width:\s*760px\s*\)/);
    expect(cssText).not.toMatch(/@media\s*\(\s*max-width:\s*759px\s*\)/);
    expect(cssText).not.toMatch(/@media\s*\(\s*max-width:\s*519px\s*\)/);
    expect(cssText).not.toMatch(/@media\s*\(\s*min-width:\s*520px\s*\)/);

    // Wide list/detail panes are independent scroll owners; narrow layouts
    // remain a single natural-height flow owned by the Workshop canvas.
    expect(workspaceCss).toMatch(
      /@container\s+draft-viewer\s*\(\s*min-width:\s*760px\s*\)\s*\{[\s\S]*?\.architect-codex-draft-panel\s*\{[^}]*height:\s*100%[\s\S]*?\.acd-list,\s*\.acd-detail\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/s,
    );

    const p1Path = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../../styles/p1-additions.css",
    );
    const p1Css = readFileSync(p1Path, "utf8");
    expect(p1Css).toMatch(
      /@container\s+draft-viewer\s*\(\s*min-width:\s*760px\s*\)\s*\{[\s\S]*?\.aw-section-slide\[data-section="codexEntries"\]\s+\.aw-section-canvas\s*\{[^}]*display:\s*flex[^}]*overflow:\s*hidden/s,
    );
  });

  it("keeps the Codex ledger and open document independently scrollable without card shells", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const cssPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "codex-draft-panel.css",
    );
    const cssText = readFileSync(cssPath, "utf8");

    // The Workshop frame is the only card. Codex is a continuous ledger /
    // document surface with independent scroll ownership at wide widths.
    const workspaceStart = cssText.indexOf("Codex draft workspace");
    expect(workspaceStart).toBeGreaterThanOrEqual(0);
    const workspaceCss = cssText.slice(workspaceStart);
    expect(workspaceCss).toMatch(
      /\.architect-codex-draft-panel\s*\{[^}]*gap:\s*0[^}]*margin:\s*0/s,
    );
    expect(workspaceCss).toMatch(
      /\.acd-list,\s*\.acd-detail\s*\{[^}]*border:\s*0[^}]*border-radius:\s*0[^}]*background:\s*transparent[^}]*box-shadow:\s*none/s,
    );
    expect(workspaceCss).toMatch(
      /\.acd-list\s*\{[^}]*border-right:\s*1px solid var\(--border-subtle\)/s,
    );
    expect(workspaceCss).toMatch(
      /\.acd-detail-layout\s*\{[^}]*display:\s*block[\s\S]*?@container\s+draft-viewer\s*\(\s*min-width:\s*1040px\s*\)\s*\{[\s\S]*?\.acd-detail-layout\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(150px,\s*190px\)/s,
    );
    expect(workspaceCss).toMatch(
      /@container\s+draft-viewer\s*\(\s*min-width:\s*760px\s*\)\s*\{[\s\S]*?\.acd-list,\s*\.acd-detail\s*\{[^}]*overflow-y:\s*auto/s,
    );
    expect(workspaceCss).toMatch(
      /\[data-mode='edit'\]\s+\.codex-detail-panel\s+\.block\s*\{[^}]*border:\s*0[^}]*border-top:\s*1px solid var\(--border-subtle\)[^}]*border-radius:\s*0[^}]*background:\s*transparent/s,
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

  it("puts description/notes last on the read-only board without editable controls", () => {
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

    expect(screen.queryByTestId("acd-description-input")).not.toBeInTheDocument();
    expect(screen.queryByTestId("acd-notes-input")).not.toBeInTheDocument();
    const metadata = screen.getByText("描述 · 备注").closest("section");
    const growth = document.querySelector(".acd-growth-current-state");
    expect(metadata).not.toBeNull();
    expect(growth).not.toBeNull();
    expect(
      growth!.compareDocumentPosition(metadata!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByText("外冷内热的仵作")).toBeInTheDocument();
    expect(screen.getByText("第三章揭示身世")).toBeInTheDocument();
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
    ]) {
      const host = fieldset.querySelector(`[data-semantic-field="${field}"]`);
      expect(host, field).not.toBeNull();
      expect(host!.closest('[aria-hidden="true"]'), field).toBeNull();
    }
    // legacyRoleContent host renders only when the migrated content is non-empty.
    expect(fieldset.querySelector('[data-semantic-field="data.legacyRoleContent"]')).toBeNull()

    const withLegacy = ArchitectCodexEntriesSchema.parse([
      {
        id: "codex:character:shen",
        name: "沈白",
        kind: "character",
        source: "migrated",
        data: { ...characterData, legacyRoleContent: "迁移原文" },
      },
    ]);
    cleanup();
    render(
      <ArchitectCodexDraftPanel
        entries={withLegacy}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );
    const legacyHost = screen
      .getByTestId("acd-detail-fieldset")
      .querySelector('[data-semantic-field="data.legacyRoleContent"]');
    expect(legacyHost).not.toBeNull();
    expect(legacyHost!.closest('[aria-hidden="true"]')).toBeNull();
  });

  it("centers the located host in the independent detail scrollport", () => {
    const scrollSpy = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollSpy;

    const { container, rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );
    const { detail, host } = installDetailScrollGeometry(
      container,
      "data.currentState",
    );

    rerender(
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

    expect(host).toHaveClass("is-semantic-target");
    expect(detail.scrollTop).toBe(550);
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it("keeps locate local even when reduced motion is preferred", () => {
    const scrollSpy = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollSpy;
    (window as { matchMedia?: unknown }).matchMedia = vi.fn(
      () => ({ matches: true }) as MediaQueryList,
    );

    const { container, rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );
    const { detail } = installDetailScrollGeometry(
      container,
      "data.contrastDetail",
    );

    rerender(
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

    expect(detail.scrollTop).toBe(550);
    expect(scrollSpy).not.toHaveBeenCalled();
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

    const { container, rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={onSelect}
        onChange={() => {}}
      />,
    );
    const { detail } = installDetailScrollGeometry(
      container,
      "data.currentState",
    );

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
    expect(detail.scrollTop).toBe(550);
    detail.scrollTop = 0;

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
    expect(detail.scrollTop).toBe(0);
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it("re-scrolls and re-latches when the nonce increments (repeat click)", () => {
    const scrollSpy = vi.fn();
    (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = scrollSpy;
    const onSelect = vi.fn();

    const { container, rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={onSelect}
        onChange={() => {}}
      />,
    );
    const { detail } = installDetailScrollGeometry(
      container,
      "data.currentState",
    );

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
    expect(detail.scrollTop).toBe(550);
    detail.scrollTop = 0;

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
    expect(detail.scrollTop).toBe(550);
    expect(scrollSpy).not.toHaveBeenCalled();
    expect(
      document.querySelector('[data-semantic-field="data.currentState"]'),
    ).toHaveClass("is-semantic-target");
  });
});

describe("ArchitectCodexDraftPanel kind grouping + roles home", () => {
  function renderPanel(props: Partial<Parameters<typeof ArchitectCodexDraftPanel>[0]> = {}) {
    return render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        {...props}
      />,
    );
  }

  it("groups the entry list by kind in fixed order with headers and counts", () => {
    const { container } = renderPanel();
    const headers = Array.from(
      container.querySelectorAll(".acd-kind-head"),
    ).map((el) => el.textContent);
    expect(headers).toEqual([
      "角色 character · 1",
      "世界规则 world_rule · 1",
      "金手指 cheat · 1",
      "术语 glossary · 1",
      "秘密 secret · 1",
    ]);
  });

  it("character rows show avatar + name + role/state/location summary", () => {
    const rich = ArchitectCodexEntriesSchema.parse([
      {
        id: "codex:character:shen",
        name: "沈照川",
        kind: "character",
        data: {
          ...characterData,
          currentLocation: "沧澜城",
          currentState: "灵根被封",
        },
      },
    ]);
    const { container } = render(
      <ArchitectCodexDraftPanel
        entries={rich}
        selectedId={null}
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );
    const row = screen.getByTestId("acd-row-codex:character:shen");
    expect(row.querySelector(".acd-avatar")).toHaveTextContent("沈");
    expect(row.querySelector(".acd-row-summary")).toHaveTextContent(
      "主角 · 灵根被封 · 沧澜城",
    );
    expect(container.querySelector(".acd-kind-head")).toHaveTextContent(
      "角色 character · 1",
    );
  });

  it("summary degrades gracefully without dangling separators (role is schema-required)", () => {
    const mk = (dataOverrides: Record<string, unknown>) =>
      ArchitectCodexEntriesSchema.parse([
        { id: "codex:character:shen", name: "阿苇", kind: "character", data: { ...characterData, ...dataOverrides } },
      ]);
    const { rerender } = render(
      <ArchitectCodexDraftPanel entries={mk({ currentState: "失踪" })} selectedId={null} onSelect={() => {}} onChange={() => {}} />,
    );
    expect(screen.getByTestId("acd-row-codex:character:shen").querySelector(".acd-row-summary"))
      .toHaveTextContent("主角 · 失踪");

    // role only (tag must NOT be appended alongside role) — no dangling separator.
    rerender(
      <ArchitectCodexDraftPanel entries={mk({})} selectedId={null} onSelect={() => {}} onChange={() => {}} />,
    );
    const summary = screen.getByTestId("acd-row-codex:character:shen").querySelector(".acd-row-summary");
    expect(summary).toHaveTextContent("主角");
    expect(summary!.textContent).not.toContain("·");
  });

  it("non-character rows stay compact (icon + name + kind line, no avatar/summary)", () => {
    renderPanel();
    const row = screen.getByTestId("acd-row-codex:world_rule:ceiling");
    expect(row.querySelector(".acd-avatar")).toBeNull();
    expect(row.querySelector(".acd-row-summary")).toBeNull();
    expect(row.querySelector(".acd-row-kind")).toHaveTextContent("世界规则 · world_rule");
  });

  it("revisionLocked freezes the whole mutation surface (fieldset disabled)", () => {
    renderPanel({ revisionLocked: true });
    expect(screen.getByTestId("acd-detail-fieldset")).toBeDisabled();
    expect(screen.getByTestId("architect-codex-draft-panel")).toHaveAttribute(
      "data-revision-locked",
      "true",
    );
  });

  it("marks the panel revise-active only when locked AND a semantic target is present", () => {
    const { container, rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        revisionLocked
      />,
    );
    expect(container.querySelector(".architect-codex-draft-panel")).not.toHaveClass("acd-revise-active");

    rerender(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        revisionLocked
        semanticHighlight={{ entryId: "codex:character:shen", field: "name", nonce: 7 }}
      />,
    );
    expect(container.querySelector(".architect-codex-draft-panel")).toHaveClass("acd-revise-active");
  });

  it("CSS contract: 修订中 tag renders on the highlighted semantic host while revise-active", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "codex-draft-panel.css"),
      "utf8",
    );
    expect(css).toMatch(/\.acd-revise-active\s+\[data-semantic-field\]\.is-semantic-target\s*\{\s*position:\s*relative/);
    expect(css).toMatch(/\.acd-revise-active\s+\[data-semantic-field\]\.is-semantic-target::after\s*\{[^}]*content:\s*['"]修订中['"]/);
  });
});

describe("ArchitectCodexDraftPanel legacy fallback gating", () => {
  function entriesWith(
    source: string | undefined,
    legacyRoleContent: string,
  ) {
    return ArchitectCodexEntriesSchema.parse([
      {
        id: "codex:character:shen",
        name: "沈白",
        kind: "character",
        ...(source !== undefined ? { source } : {}),
        data: { ...characterData, legacyRoleContent },
      },
    ]);
  }

  it("architect/non-migrated entry never shows the legacy block, even with content", () => {
    render(
      <ArchitectCodexDraftPanel
        entries={entriesWith("architect", "迁移原文")}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );
    expect(
      screen
        .getByTestId("acd-detail-fieldset")
        .querySelector('[data-semantic-field="data.legacyRoleContent"]'),
    ).toBeNull();
  });

  it("migrated entry with empty legacy content does not show the block", () => {
    render(
      <ArchitectCodexDraftPanel
        entries={entriesWith("migrated", "")}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );
    expect(
      screen
        .getByTestId("acd-detail-fieldset")
        .querySelector('[data-semantic-field="data.legacyRoleContent"]'),
    ).toBeNull();
  });

  it("migrated entry with non-empty legacy content shows the read-only block", () => {
    render(
      <ArchitectCodexDraftPanel
        entries={entriesWith("migrated", "迁移原文")}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );
    const host = screen
      .getByTestId("acd-detail-fieldset")
      .querySelector('[data-semantic-field="data.legacyRoleContent"]');
    expect(host).not.toBeNull();
    expect(host!.closest('[aria-hidden="true"]')).toBeNull();
    expect(within(host as HTMLElement).getByLabelText("迁移遗留")).toHaveValue("迁移原文");
  });
});
