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
        // label 是首个文本节点；chip badge（秘密待确认数）不参与此断言
        .map((button) => button.firstChild?.textContent),
    ).toEqual(["全部", "角色", "规则", "金手指", "术语", "秘密"]);
    expect(screen.getByTestId("acd-row-codex:character:shen")).toHaveTextContent("沈白");
    expect(screen.getByText(/主角 · DRAFT/)).toBeInTheDocument();
    expect(screen.getByText("MAJOR")).toBeInTheDocument();
    // EntryFacts sidebar is gone — identity lives in the CodexDetail dhead.
    expect(screen.getByTestId("acd-kind-badge")).toHaveTextContent("CHARACTER");
    expect(screen.queryByTestId("acd-entry-id")).not.toBeInTheDocument();
    expect(screen.queryByTestId("acd-facts")).not.toBeInTheDocument();
    expect(document.querySelector(".dhead .davatar")).toHaveTextContent("沈");
    expect(document.querySelector(".verbadge .acd-major-badge")).toHaveTextContent("MAJOR");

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
    const { rerender } = render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:secret:ash"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );

    const btn = screen.getByTestId("secret-author-approved");
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("secret-reveal-schedule"), {
      target: { value: "第 80 章揭晓" },
    });
    const withSchedule = onChange.mock.calls[0]![0] as ArchitectCodexEntries;
    const secret = withSchedule.find((e) => e.id === "codex:secret:ash")!;
    expect(secret.kind === "secret" && secret.data.revealSchedule).toBe("第 80 章揭晓");
    expect(secret.id).toBe("codex:secret:ash");
    expect(secret.name).toBe("灰烬真凶");

    // schedule 就位后 header 按钮解锁，点击置 authorApproved
    rerender(
      <ArchitectCodexDraftPanel
        entries={withSchedule}
        selectedId="codex:secret:ash"
        onSelect={() => {}}
        onChange={onChange}
      />,
    );
    const btn2 = screen.getByTestId("secret-author-approved");
    expect(btn2).toBeEnabled();
    fireEvent.click(btn2);
    const approved = onChange.mock.calls.at(-1)![0] as ArchitectCodexEntries;
    const approvedSecret = approved.find((e) => e.id === "codex:secret:ash")!;
    expect(
      approvedSecret.kind === "secret" && approvedSecret.data.authorApproved,
    ).toBe(true);
  });

  it("keeps approval disabled in readOnly without onSecretApprove", () => {
    const withSchedule = entries.map((e) =>
      e.id === "codex:secret:ash" && e.kind === "secret"
        ? { ...e, data: { ...e.data, revealSchedule: "第 80 章揭晓" } }
        : e,
    );
    render(
      <ArchitectCodexDraftPanel
        entries={withSchedule}
        selectedId="codex:secret:ash"
        onSelect={() => {}}
        onChange={() => {}}
        readOnly
      />,
    );
    expect(screen.getByTestId("secret-author-approved")).toBeDisabled();
  });

  it("routes approval through onSecretApprove in readOnly view mode", () => {
    const onApprove = vi.fn();
    const onChange = vi.fn();
    const withSchedule = entries.map((e) =>
      e.id === "codex:secret:ash" && e.kind === "secret"
        ? { ...e, data: { ...e.data, revealSchedule: "第 80 章揭晓" } }
        : e,
    );
    render(
      <ArchitectCodexDraftPanel
        entries={withSchedule}
        selectedId="codex:secret:ash"
        onSelect={() => {}}
        onChange={onChange}
        readOnly
        onSecretApprove={onApprove}
      />,
    );
    const btn = screen.getByTestId("secret-author-approved");
    expect(btn).toBeEnabled();
    fireEvent.click(btn);
    expect(onChange).not.toHaveBeenCalled();
    expect(onApprove).toHaveBeenCalledWith("codex:secret:ash", true);
  });

  it("shows secret finalization badges on the filter chip and entry row", () => {
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:secret:ash"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );
    // fixture ash：无 schedule + 未确认 → 1 个 task / 2 条 reasons
    expect(screen.getByTestId("acd-filter-secret-badge")).toHaveTextContent("1");
    expect(
      screen.getByTestId("acd-row-badge-codex:secret:ash"),
    ).toHaveTextContent("2");
  });

  it("hides secret badges once approved with a schedule", () => {
    const approvedEntries = entries.map((e) =>
      e.id === "codex:secret:ash" && e.kind === "secret"
        ? {
            ...e,
            data: { ...e.data, revealSchedule: "第 80 章", authorApproved: true },
          }
        : e,
    );
    render(
      <ArchitectCodexDraftPanel
        entries={approvedEntries}
        selectedId="codex:secret:ash"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByTestId("acd-filter-secret-badge")).toBeNull();
    expect(screen.queryByTestId("acd-row-badge-codex:secret:ash")).toBeNull();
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

  it("places the envelope fields after character data (EntryFacts sidebar is gone)", () => {
    render(
      <ArchitectCodexDraftPanel
        entries={entries}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
      />,
    );

    // EntryFacts sidebar removed — kind/version identity lives in the dhead
    // badges; envelope tags moved into the 信封字段 block.
    expect(screen.queryByTestId("acd-entry-id")).not.toBeInTheDocument();
    expect(screen.queryByTestId("acd-facts")).not.toBeInTheDocument();
    expect(screen.getByTestId("acd-kind-badge")).toHaveTextContent("CHARACTER");
    expect(screen.getByTestId("acd-top-level-fields")).toHaveTextContent("信封字段");

    const constraints = screen.getByTestId("acd-behavioral-constraints");
    const metadata = screen.getByTestId("acd-top-level-fields");
    expect(
      constraints.compareDocumentPosition(metadata) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("readOnly renders the disabled character form and never fires onChange", () => {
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
    // Same form as edit mode: the name control is always the input, locked
    // via the disabled fieldset — there is no separate reading board.
    const nameInput = screen.getByTestId("acd-name-input");
    expect(nameInput).toHaveValue("沈白");
    expect(nameInput).toBeDisabled();
    expect(screen.queryByTestId("acd-name-output")).not.toBeInTheDocument();
    expect(screen.getByTestId("acd-detail-fieldset")).toBeDisabled();
    // 阅读态/编辑态指示已移除：只读由 disabled fieldset 表达，无独立指示件
    expect(document.querySelector(".acd-detail-status")).toBeNull();
    const currentState = document.querySelector(
      '[data-semantic-field="data.currentState"] :is(input, textarea)',
    );
    expect(currentState).not.toBeNull();
    expect(currentState).toBeDisabled();
    expect(document.querySelector(".acd-read-field")).toBeNull();
    fireEvent.change(nameInput, { target: { value: "沈白改名" } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("locked motivation mcards and canonical currentState come from the disabled form", () => {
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
            currentStage: "成长阶段文本",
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

    const motiv = document.querySelector(".motiv");
    expect(motiv).not.toBeNull();
    const mcards = motiv!.querySelectorAll(".mcard");
    expect(mcards).toHaveLength(2);
    const surface = within(mcards[0] as HTMLElement).getByLabelText("表层动机");
    const hidden = within(mcards[1] as HTMLElement).getByLabelText("里层动机");
    expect(surface).toHaveValue("表层动机内容");
    expect(hidden).toHaveValue("隐藏动机内容");
    expect(surface).toBeDisabled();
    expect(hidden).toBeDisabled();

    const stateHost = document.querySelector(
      '[data-semantic-field="data.currentState"]',
    );
    expect(stateHost).not.toBeNull();
    expect(within(stateHost as HTMLElement).getByLabelText("当前状态")).toHaveValue(
      "顶部唯一状态",
    );
    // growthArc.currentStage stays in its own 当前阶段 control — the canonical
    // currentState field never borrows the stale stage value.
    expect(screen.getByLabelText("当前阶段")).toHaveValue("成长阶段文本");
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
    // Foreign entryId: the name host (the .acd-entry-name wrapper) exists but
    // never latches the marker classes, and no card is portaled in.
    const nameOut = document.querySelector(".acd-entry-name");
    expect(nameOut).not.toBeNull();
    expect(nameOut).not.toHaveClass("is-semantic-target");
    expect(nameOut).not.toHaveClass("acd-marker-host");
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
    const nameOwn = document.querySelector(".acd-entry-name");
    expect(nameOwn).not.toBeNull();
    expect(nameOwn).toHaveClass("is-semantic-target");
    expect(nameOwn).toHaveClass("acd-marker-host");
    expect(nameOwn).toHaveAttribute("data-marker-issue-id", "issue-own");
    // The card portals into a slot appended to the real field host.
    const slot = nameOwn!.querySelector(".acd-marker-card-slot");
    expect(slot).not.toBeNull();
    expect(within(slot as HTMLElement).getByTestId("own-name-marker")).toBeInTheDocument();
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

    // data-semantic-field lives on the .acd-entry-name wrapper (the host),
    // not on the input itself.
    const input = screen.getByTestId("acd-name-input");
    const host = input.closest<HTMLElement>(".acd-entry-name");
    if (!host) throw new Error("expected editable name marker host");
    expect(host).toHaveAttribute("data-semantic-field", "name");
    expect(host).toHaveClass("is-semantic-target");
    expect(host).toHaveClass("acd-marker-host");
    expect(host).not.toHaveClass("acd-read-field-marker");
    expect(host).toHaveAttribute("data-marker-issue-id", "issue-edit-name");
    const slot = host.querySelector(".acd-marker-card-slot");
    expect(slot).not.toBeNull();
    expect(within(slot as HTMLElement).getByTestId("edit-name-marker")).toBeInTheDocument();
  });

  it("readOnly disabled form hosts every CODEX_CHARACTER_SEMANTIC_FIELDS target", () => {
    // Contract: marker/reviser may only target these scalars — each needs a
    // visible host. Array fields must not invent data-semantic-field markers.
    // The hosts live in the shared edit form, so they exist identically when
    // the fieldset is disabled; legacyRoleContent needs a migrated entry with
    // non-empty legacy content.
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
    const migrated = ArchitectCodexEntriesSchema.parse([
      {
        id: "codex:character:shen",
        name: "沈白",
        kind: "character",
        source: "migrated",
        data: { ...characterData, legacyRoleContent: "迁移原文" },
      },
    ]);
    render(
      <ArchitectCodexDraftPanel
        entries={migrated}
        selectedId="codex:character:shen"
        onSelect={() => {}}
        onChange={() => {}}
        readOnly
      />,
    );
    const fieldset = screen.getByTestId("acd-detail-fieldset");
    expect(fieldset).toBeDisabled();
    // name host 在 dhead（fieldset 之外），语义宿主查询以 wrapper 为根
    const detail = document.querySelector(".acd-detail-body")!;
    for (const field of required) {
      expect(
        detail.querySelector(`[data-semantic-field="${field}"]`),
      ).not.toBeNull();
    }
    expect(
      detail.querySelector('[data-semantic-field="data.behavioralConstraints"]'),
    ).toBeNull();
  });

  it("readOnly secret entries render the disabled secret form", () => {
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
    // Locked = the same SecretDraftForm under a disabled fieldset, not a
    // separate 定义 reading board.
    expect(screen.queryByText("定义")).not.toBeInTheDocument();
    expect(screen.getByTestId("acd-detail-fieldset")).toBeDisabled();
    expect(screen.getByTestId("secret-draft-form")).toBeInTheDocument();
    const text = screen.getByTestId("secret-text");
    expect(text).toHaveValue("真凶是内应");
    expect(text).toBeDisabled();
    expect(screen.getByTestId("secret-reveal-schedule")).toBeDisabled();
    fireEvent.change(text, { target: { value: "改动" } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("CSS layout uses draft-viewer container bands 759/760 (not viewport)", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const cssPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "codex-draft-panel.css",
    );
    const cssText = readFileSync(cssPath, "utf8");

    // The old workspace section and the 519/520 bands are gone.
    expect(cssText).not.toContain("Codex draft workspace");
    expect(cssText).not.toContain("@container draft-viewer (max-width: 519px)");
    expect(cssText).not.toContain("(min-width: 520px)");

    // Standard draft-viewer container contract bands
    expect(cssText).toContain("@container draft-viewer (max-width: 759px)");
    expect(cssText).toContain("@container draft-viewer (min-width: 760px)");

    // Default (narrow): single column
    expect(cssText).toMatch(
      /\.architect-codex-draft-panel\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s,
    );

    // Wide (>=760cqi): catalogue ledger | open document proportions.
    expect(cssText).toMatch(
      /@container\s+draft-viewer\s*\(\s*min-width:\s*760px\s*\)\s*\{[\s\S]*?grid-template-columns:\s*minmax\(210px,\s*27%\)\s+minmax\(0,\s*1fr\)/,
    );

    // Must not use viewport media for the layout switch
    expect(cssText).not.toMatch(/@media\s*\(\s*min-width:\s*760px\s*\)/);
    expect(cssText).not.toMatch(/@media\s*\(\s*max-width:\s*759px\s*\)/);
    expect(cssText).not.toMatch(/@media\s*\(\s*max-width:\s*519px\s*\)/);
    expect(cssText).not.toMatch(/@media\s*\(\s*min-width:\s*520px\s*\)/);

    // Wide list/detail panes are independent scroll owners; narrow layouts
    // remain a single natural-height flow owned by the Workshop canvas.
    expect(cssText).toMatch(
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

    // The Workshop frame is the only card. The panel is a flat split with no
    // card shells on either pane; the form skin lives in CodexDetail.css.
    expect(cssText).toMatch(
      /\.architect-codex-draft-panel\s*\{[^}]*gap:\s*0[^}]*background:\s*transparent/s,
    );
    // The ledger keeps a hairline divider; neither pane is a radius/background
    // card shell.
    expect(cssText).toMatch(
      /\.acd-list\s*\{[^}]*border-right:\s*1px solid var\(--border-subtle\)/s,
    );
    expect(cssText).not.toMatch(/\.acd-list\s*\{[^}]*border-radius/s);
    expect(cssText).not.toMatch(/\.acd-detail\s*\{[^}]*border-radius/s);
    // Wide band: each pane owns its scrollport.
    expect(cssText).toMatch(
      /@container\s+draft-viewer\s*\(\s*min-width:\s*760px\s*\)\s*\{[\s\S]*?\.acd-list,\s*\.acd-detail\s*\{[^}]*overflow-y:\s*auto/s,
    );
    // Narrow band: the divider moves from the side to the bottom edge.
    expect(cssText).toMatch(
      /@container\s+draft-viewer\s*\(\s*max-width:\s*759px\s*\)\s*\{[\s\S]*?\.acd-list\s*\{[^}]*border-right:\s*0[^}]*border-bottom:\s*1px solid var\(--border-subtle\)/s,
    );
    // The EntryFacts side rail and the draft block overrides are gone — form
    // blocks are skinned entirely by CodexDetail.css.
    expect(cssText).not.toContain("acd-detail-layout");
    expect(cssText).not.toContain(".codex-detail-panel .block");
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

    const nameHost = document.querySelector(
      '[data-codex-entry-id="codex:character:shen"] [data-semantic-field="name"]',
    );
    expect(nameHost).not.toBeNull();
    expect(nameHost).toHaveClass("acd-entry-name");
    expect(nameHost).toHaveClass("is-semantic-target");
    expect(document.querySelector(".acd-detail-body")).toHaveAttribute(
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

  it("keeps description/notes last as disabled controls on the read-only form", () => {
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

    // Locked = same envelope controls under the disabled fieldset, not a
    // separate read-only metadata section.
    const description = screen.getByTestId("acd-description-input");
    const notes = screen.getByTestId("acd-notes-input");
    expect(description).toHaveValue("外冷内热的仵作");
    expect(notes).toHaveValue("第三章揭示身世");
    expect(description).toBeDisabled();
    expect(notes).toBeDisabled();

    // The 信封字段 block still follows the generated character structure.
    const metadata = screen.getByTestId("acd-top-level-fields");
    expect(metadata).toHaveTextContent("信封字段");
    const constraints = screen.getByTestId("acd-behavioral-constraints");
    expect(
      constraints.compareDocumentPosition(metadata) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.change(description, { target: { value: "改动" } });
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
    // name host 在 dhead（fieldset 之外），语义宿主查询以 wrapper 为根
    const fieldset = document.querySelector(".acd-detail-body")!;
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
      "角色1",
      "世界规则1",
      "金手指1",
      "术语1",
      "秘密1",
    ]);
    // Header = kind icon + 中文名 + count pill (no latin kind suffix).
    const head = container.querySelector(".acd-kind-head");
    expect(head!.querySelector(".acd-kind-ic svg")).not.toBeNull();
    expect(head!.querySelector(".acd-ct")).toHaveTextContent("1");
  });

  it("character rows show kind icon + name + role/state/location summary", () => {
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
    // .acd-avatar is gone — every row leads with the kind icon.
    expect(row.querySelector(".acd-avatar")).toBeNull();
    expect(row.querySelector(".acd-row-ic svg")).not.toBeNull();
    expect(row.querySelector(".acd-row-name")).toHaveTextContent("沈照川");
    expect(row.querySelector(".acd-row-summary")).toHaveTextContent(
      "主角 · 灵根被封 · 沧澜城",
    );
    expect(container.querySelector(".acd-kind-head")).toHaveTextContent(
      "角色1",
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

  it("non-character rows stay compact (icon + name only, no avatar/summary/kind line)", () => {
    renderPanel();
    const row = screen.getByTestId("acd-row-codex:world_rule:ceiling");
    expect(row.querySelector(".acd-avatar")).toBeNull();
    expect(row.querySelector(".acd-row-summary")).toBeNull();
    expect(row.querySelector(".acd-row-kind")).toBeNull();
    expect(row.querySelector(".acd-row-ic svg")).not.toBeNull();
    expect(row.querySelector(".acd-row-name")).toHaveTextContent("战力天花板");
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
