import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArchitectCodexEntriesSchema,
  type ArchitectCodexEntries,
  type ArchitectCodexKind,
  type CharacterCodexEntry,
} from "@muses/writing-contracts";
import {
  IconAlertTriangle,
  IconCheck,
  IconFileText,
  IconHexagon,
  IconLock,
  IconSparkle,
  IconUser,
} from "../../icons.js";
import { CharacterForm } from "../outline-workshop/codex-detail/CharacterForm.js";
import { CheatForm } from "../outline-workshop/codex-detail/CheatForm.js";
import { GlossaryForm } from "../outline-workshop/codex-detail/GlossaryForm.js";
import { WorldRuleForm } from "../outline-workshop/codex-detail/WorldRuleForm.js";
import { ChipList } from "../outline-workshop/codex-detail/fields/ChipList.js";
import { SecretDraftForm, canApproveSecret, secretApprovalValidation } from "./SecretDraftForm.js";
import { deriveSecretFinalizationTasks } from "./secret-finalization.js";
import { centerElementLocally } from "./local-scroll.js";
import "../outline-workshop/CodexDetail.css";
import "./codex-draft-panel.css";

export interface ArchitectCodexSemanticHighlight {
  readonly entryId: string;
  readonly field: string;
  /**
   * Locate request discriminator: the panel effect keys on primitives, so a
   * repeat click must bump the nonce to re-scroll/re-latch; a fresh object
   * with the same nonce is a no-op.
   */
  readonly nonce: number;
}

/**
 * One visible MarkerIssueCard placed beside a real Codex field.
 * The panel receives this from SectionPanel so it does not reproduce marker
 * state or Reviser actions locally. The card is portaled into the matching
 * `[data-semantic-field]` host (uniform across edit/read-only modes — the
 * read-only mode is the same form under `fieldset disabled`, not a separate
 * reading board).
 */
export interface ArchitectCodexMarkerPresentation {
  readonly entryId: string;
  readonly field: string;
  readonly issueId: string;
  readonly card: ReactNode;
}

export interface ArchitectCodexDraftPanelProps {
  /** Raw draft payload — validated with ArchitectCodexEntriesSchema (fail-closed). */
  readonly entries: unknown;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onChange: (entries: ArchitectCodexEntries) => void;
  /** When true, forms/inputs are locked and onChange never fires. */
  readonly readOnly?: boolean;
  readonly disabled?: boolean;
  /**
   * Whole-surface freeze while a revise session is active on this section
   * (passthrough of SectionPanelCustomBodyContext.revisionLocked — never a
   * locally rebuilt session state).
   */
  readonly revisionLocked?: boolean;
  /**
   * Locate/highlight a character semantic field host (`entryId` + `field`).
   * Applies existing `is-semantic-target` class (does not own CSS tokens)
   * and nearest-scrolls the host into view via the outer Workshop canvas.
   */
  readonly semanticHighlight?: ArchitectCodexSemanticHighlight | null;
  readonly markerPresentation?: ArchitectCodexMarkerPresentation | null | undefined;
  /**
   * Local editor gate for Workshop save/audit.
   * Blank/invalid local name → `{ unpersisted: true, serializable: false }`.
   * Valid emit / selection·entries reset / locked → `{ unpersisted: false, serializable: true }`.
   */
  readonly onLocalEditorStateChange?: (
    state: ArchitectCodexLocalEditorState,
  ) => void;
  /**
   * Secret 作者确认专用通道。view 态（readOnly 且非 revisionLocked）下确认
   * 按钮仍可点击，经此回调发出 (entryId, approved) —— 父级走就地签署 IPC，
   * 不进编辑态、不 fork 新版本。编辑态下按钮不走此通道（用 patchData）。
   */
  readonly onSecretApprove?: (entryId: string, approved: boolean) => void;
}

/** Local (not yet canonical) editor status for parent save/audit gating. */
export interface ArchitectCodexLocalEditorState {
  readonly unpersisted: boolean;
  readonly serializable: boolean;
}

type DraftEntry = ArchitectCodexEntries[number];
type DraftCharacterEntry = Extract<DraftEntry, { kind: "character" }>;
type CharacterData = CharacterCodexEntry["data"];

export type ArchitectCodexEntriesParseResult =
  | { readonly ok: true; readonly entries: ArchitectCodexEntries }
  | { readonly ok: false; readonly error: string };

const KIND_LABEL: Record<ArchitectCodexKind, string> = {
  character: "角色",
  world_rule: "世界规则",
  cheat: "金手指",
  glossary: "术语",
  secret: "秘密",
};

const KIND_ICON = {
  character: IconUser,
  world_rule: IconHexagon,
  cheat: IconSparkle,
  glossary: IconFileText,
  secret: IconLock,
} as const;

/** Roles home: characters always first; empty groups hidden. */
const KIND_GROUP_ORDER: readonly ArchitectCodexKind[] = [
  "character",
  "world_rule",
  "cheat",
  "glossary",
  "secret",
];

const ROLE_LABEL: Record<CharacterCodexEntry["data"]["role"], string> = {
  protagonist: "主角",
  antagonist: "反派",
  ally: "盟友",
  minor: "配角",
  mentioned: "提及",
};

type CatalogFilter = "all" | ArchitectCodexKind;

const CATALOG_FILTERS: readonly {
  value: CatalogFilter;
  label: string;
  testId: string;
}[] = [
  { value: "all", label: "全部", testId: "all" },
  { value: "character", label: "角色", testId: "character" },
  { value: "world_rule", label: "规则", testId: "world-rule" },
  { value: "cheat", label: "金手指", testId: "cheat" },
  { value: "glossary", label: "术语", testId: "glossary" },
  { value: "secret", label: "秘密", testId: "secret" },
];

function isMajorCharacter(entry: DraftEntry): entry is DraftCharacterEntry {
  return entry.kind === "character"
    && (entry.data.role === "protagonist"
      || entry.data.role === "antagonist"
      || entry.data.role === "ally");
}

function entrySubtitle(entry: DraftEntry): string {
  const source = entry.source?.toUpperCase() ?? "DRAFT";
  if (entry.kind !== "character") {
    return `${KIND_LABEL[entry.kind]} · ${source}`;
  }
  return `${ROLE_LABEL[entry.data.role]} · ${source}`;
}

/**
 * Character row summary — derived ONLY from data.role / currentState /
 * currentLocation (never a persisted tier). Falls back to the first stable
 * tag, then 待补充; separators only ever join non-empty parts.
 */
function characterRowSummary(entry: DraftCharacterEntry): string {
  const parts = [
    ROLE_LABEL[entry.data.role] ?? "",
    entry.data.currentState ?? "",
    entry.data.currentLocation ?? "",
  ].filter((part) => part.trim().length > 0);
  if (parts.length > 0) return parts.join(" · ");
  const tag = entry.tags?.find((t) => t.trim().length > 0);
  return tag ?? "待补充";
}

/**
 * Strict Architect draft validation — hook / unknown kinds fail closed
 * (never silently dropped).
 */
export function parseArchitectCodexEntries(
  entries: unknown,
): ArchitectCodexEntriesParseResult {
  const result = ArchitectCodexEntriesSchema.safeParse(entries);
  if (!result.success) {
    const detail = result.error.issues
      .slice(0, 4)
      .map((issue) => {
        const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
        return `${path}${issue.message}`;
      })
      .join("; ");
    return {
      ok: false,
      error: detail || "ArchitectCodexEntriesSchema validation failed",
    };
  }
  return { ok: true, entries: result.data };
}

function replaceEntryData(
  entries: ArchitectCodexEntries,
  id: string,
  data: DraftEntry["data"],
): ArchitectCodexEntries {
  return entries.map((entry) => {
    if (entry.id !== id) return entry;
    return { ...entry, data } as DraftEntry;
  });
}

function replaceEntryName(
  entries: ArchitectCodexEntries,
  id: string,
  name: string,
): ArchitectCodexEntries {
  return entries.map((entry) =>
    entry.id === id ? ({ ...entry, name } as DraftEntry) : entry,
  );
}

/** Top-level scalar/array patch (description/notes/tags) — envelope keys preserved. */
function replaceEntryTopLevel(
  entries: ArchitectCodexEntries,
  id: string,
  partial: { description?: string; notes?: string; tags?: string[] },
): ArchitectCodexEntries {
  return entries.map((entry) =>
    entry.id === id ? ({ ...entry, ...partial } as DraftEntry) : entry,
  );
}

function escapeCssIdent(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/["\\]/gu, "\\$&");
}

/** Local adapter — CharacterForm does not expose behavioralConstraints. */
function CharacterDraftAdapter({
  data,
  onChange,
  showLegacyRoleContent = true,
}: {
  readonly data: CharacterData;
  readonly onChange: (data: CharacterData) => void;
  readonly showLegacyRoleContent?: boolean;
}) {
  return (
    <>
      <CharacterForm
        data={data}
        onChange={onChange}
        showLegacyRoleContent={showLegacyRoleContent}
      />
      <div className="block" data-testid="acd-behavioral-constraints">
        <div className="block-h">
          <span className="ic" aria-hidden="true">
            <IconLock size={15} />
          </span>
          <h5>行为硬约束</h5>
        </div>
        <div className="block-b">
          <ChipList
            label="behavioralConstraints"
            values={data.behavioralConstraints}
            onChange={(behavioralConstraints) =>
              onChange({ ...data, behavioralConstraints })
            }
          />
        </div>
      </div>
    </>
  );
}

/**
 * Draft envelope subset (tags/description/notes — the draft schema carries no
 * aliases/status/revealChapter/visibilityRange). The `.field` wrappers are the
 * real semantic hosts for marker locate — no hidden spans anywhere. Rendered
 * for every kind so the detail matches the canonical Codex envelope layout.
 */
function EntryNotesField({
  notes,
  onPatch,
}: {
  readonly notes: string;
  readonly onPatch: (partial: { notes?: string }) => void;
}) {
  return (
    <div className="field" data-semantic-field="notes">
      <label className="label" htmlFor="acd-entry-notes">
        备注
      </label>
      <textarea
        id="acd-entry-notes"
        className="inp"
        aria-label="词条备注"
        data-testid="acd-notes-input"
        value={notes}
        onChange={(event) => onPatch({ notes: event.currentTarget.value })}
      />
    </div>
  );
}

function EntryEnvelopeFields({
  tags,
  description,
  notes,
  onPatch,
  notesPlacement = "inline",
}: {
  readonly tags: readonly string[];
  readonly description: string;
  readonly notes: string;
  readonly onPatch: (
    partial: { description?: string; notes?: string; tags?: string[] },
  ) => void;
  /** 'end'：备注不内联，由调用方在末尾渲染（secret 分支定制）。 */
  readonly notesPlacement?: "inline" | "end";
}) {
  return (
    <div className="block" data-testid="acd-top-level-fields">
      <div className="block-h">
        <span className="ic" aria-hidden="true">
          <IconFileText size={15} />
        </span>
        <h5>信封字段</h5>
      </div>
      <div className="block-b">
        <div className="field">
          <ChipList
            label="标签"
            values={[...tags]}
            onChange={(nextTags) => onPatch({ tags: nextTags })}
          />
        </div>
        <div className="field" data-semantic-field="description">
          <label className="label" htmlFor="acd-entry-description">
            描述
          </label>
          <textarea
            id="acd-entry-description"
            className="inp"
            aria-label="词条描述"
            data-testid="acd-description-input"
            value={description}
            onChange={(event) => onPatch({ description: event.currentTarget.value })}
          />
        </div>
        {notesPlacement === "inline" ? (
          <EntryNotesField notes={notes} onPatch={onPatch} />
        ) : null}
      </div>
    </div>
  );
}

export function ArchitectCodexDraftPanel({
  entries,
  selectedId,
  onSelect,
  onChange,
  readOnly = false,
  disabled = false,
  revisionLocked = false,
  semanticHighlight = null,
  markerPresentation = null,
  onLocalEditorStateChange,
  onSecretApprove,
}: ArchitectCodexDraftPanelProps) {
  const locked = readOnly || disabled || revisionLocked;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const parsed = useMemo(() => parseArchitectCodexEntries(entries), [entries]);
  const validEntries = parsed.ok ? parsed.entries : null;

  const selected = useMemo(() => {
    if (!validEntries) return null;
    return validEntries.find((entry) => entry.id === selectedId) ?? null;
  }, [validEntries, selectedId]);

  // Secret 待确认通知 model：chip/行 badge 共用同一派生（确认后自动消失）
  const secretTasks = useMemo(
    () => deriveSecretFinalizationTasks(validEntries ?? []),
    [validEntries],
  );
  const secretTaskByEntryId = useMemo(
    () => new Map(secretTasks.map((task) => [task.entryId, task])),
    [secretTasks],
  );

  const [localName, setLocalName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>("all");
  /** True only while the user is mid-edit with a divergent/invalid local name. */
  const [nameDraftActive, setNameDraftActive] = useState(false);
  /** Portal mount point appended to the active marker's semantic field host. */
  const [markerSlot, setMarkerSlot] = useState<HTMLElement | null>(null);

  const onLocalEditorStateChangeRef = useRef(onLocalEditorStateChange);
  onLocalEditorStateChangeRef.current = onLocalEditorStateChange;
  const lastLocalStateRef = useRef<ArchitectCodexLocalEditorState | null>(null);

  const reportLocalEditorState = useCallback(
    (state: ArchitectCodexLocalEditorState) => {
      const prev = lastLocalStateRef.current;
      if (
        prev &&
        prev.unpersisted === state.unpersisted &&
        prev.serializable === state.serializable
      ) {
        return;
      }
      lastLocalStateRef.current = state;
      onLocalEditorStateChangeRef.current?.(state);
    },
    [],
  );

  useEffect(() => {
    if (!selected) {
      setLocalName("");
      setNameError(null);
      setNameDraftActive(false);
      return;
    }
    setLocalName(selected.name);
    setNameError(null);
    setNameDraftActive(false);
  }, [selected?.id, selected?.name]);

  useEffect(() => {
    if (locked) {
      reportLocalEditorState({ unpersisted: false, serializable: true });
      return;
    }
    const blocked =
      nameDraftActive &&
      (nameError !== null || localName.trim().length === 0);
    if (blocked) {
      reportLocalEditorState({ unpersisted: true, serializable: false });
    } else {
      reportLocalEditorState({ unpersisted: false, serializable: true });
    }
  }, [locked, nameDraftActive, nameError, localName, reportLocalEditorState]);

  // Select owning entry, latch `is-semantic-target` on the entryId+field
  // host, then scroll it into view. On wide layouts the detail board is its
  // own scrollport; on narrow layouts the Workshop canvas remains the owner.
  // Effect keys on primitives — parent may build the highlight object inline;
  // only a nonce bump re-triggers the locate.
  const highlightEntryId = semanticHighlight?.entryId ?? null;
  const highlightField = semanticHighlight?.field ?? null;
  const highlightNonce = semanticHighlight?.nonce ?? null;

  useEffect(() => {
    if (
      highlightEntryId === null ||
      highlightField === null ||
      highlightNonce === null
    ) {
      return;
    }
    const entryId = highlightEntryId;
    const field = highlightField;
    if (selectedId !== entryId) {
      onSelect(entryId);
      return;
    }
    const root = rootRef.current;
    if (!root) return;
    const selector =
      `[data-codex-entry-id="${escapeCssIdent(entryId)}"]` +
      ` [data-semantic-field="${escapeCssIdent(field)}"]`;
    const el = root.querySelector<HTMLElement>(selector);
    if (!el) return;
    el.classList.add("is-semantic-target");
    const reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const detailScrollOwner = el.closest<HTMLElement>(".acd-detail");
    if (detailScrollOwner) {
      // Do not call Element.scrollIntoView here: it can pull the outer
      // SectionDeck as well as the Codex detail pane, recreating the old
      // sidebar/board coupled-scroll regression.
      centerElementLocally(detailScrollOwner, el, "vertical");
    } else {
      el.scrollIntoView?.({
        block: "nearest",
        inline: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
    }
    return () => {
      el.classList.remove("is-semantic-target");
    };
  }, [highlightEntryId, highlightField, highlightNonce, selectedId, onSelect]);

  // Marker card portal: the card lands inside the REAL field host
  // (`[data-semantic-field]`), identically in edit and read-only modes — the
  // read-only mode is the same form under `fieldset disabled`, so the host
  // always exists. The host also latches the marker outline + 审阅标记 tag.
  const markerEntryId = markerPresentation?.entryId ?? null;
  const markerField = markerPresentation?.field ?? null;
  const markerIssueId = markerPresentation?.issueId ?? null;

  useEffect(() => {
    if (
      markerEntryId === null ||
      markerField === null ||
      markerIssueId === null ||
      selectedId !== markerEntryId
    ) {
      setMarkerSlot(null);
      return;
    }
    const root = rootRef.current;
    if (!root) return;
    const selector =
      `[data-codex-entry-id="${escapeCssIdent(markerEntryId)}"]` +
      ` [data-semantic-field="${escapeCssIdent(markerField)}"]`;
    const el = root.querySelector<HTMLElement>(selector);
    if (!el) {
      setMarkerSlot(null);
      return;
    }
    el.classList.add("is-semantic-target", "acd-marker-host");
    el.setAttribute("data-marker-issue-id", markerIssueId);
    const slot = document.createElement("div");
    slot.className = "acd-marker-card-slot";
    el.appendChild(slot);
    setMarkerSlot(slot);
    return () => {
      el.classList.remove("is-semantic-target", "acd-marker-host");
      el.removeAttribute("data-marker-issue-id");
      slot.remove();
      setMarkerSlot(null);
    };
  }, [markerEntryId, markerField, markerIssueId, selectedId, locked]);

  const emitValid = useCallback(
    (next: ArchitectCodexEntries) => {
      const checked = ArchitectCodexEntriesSchema.safeParse(next);
      if (!checked.success) return false;
      onChange(checked.data);
      return true;
    },
    [onChange],
  );

  const patchData = useCallback(
    (data: DraftEntry["data"]) => {
      if (locked || !validEntries || !selected) return;
      emitValid(replaceEntryData(validEntries, selected.id, data));
    },
    [locked, validEntries, selected, emitValid],
  );

  const patchTopLevel = useCallback(
    (partial: { description?: string; notes?: string; tags?: string[] }) => {
      if (locked || !validEntries || !selected) return;
      emitValid(replaceEntryTopLevel(validEntries, selected.id, partial));
    },
    [locked, validEntries, selected, emitValid],
  );

  const onNameInput = useCallback(
    (value: string) => {
      if (locked || !validEntries || !selected) return;
      setNameDraftActive(true);
      setLocalName(value);
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        // Tolerate blank local draft — do not emit invalid canonical array.
        setNameError("名称不能为空");
        return;
      }
      const next = replaceEntryName(validEntries, selected.id, trimmed);
      if (!emitValid(next)) {
        setNameError("名称未通过校验");
        return;
      }
      setNameError(null);
      setNameDraftActive(false);
    },
    [locked, validEntries, selected, emitValid],
  );

  const formOnChange = locked ? () => {} : patchData;

  const catalogEntries = useMemo(() => {
    if (!validEntries) return [];
    if (catalogFilter === "all") return validEntries;
    return validEntries.filter((entry) => entry.kind === catalogFilter);
  }, [catalogFilter, validEntries]);

  useEffect(() => {
    if (
      semanticHighlight !== null
      || selectedId !== null
      || !validEntries
      || validEntries.length === 0
    ) {
      return;
    }
    onSelect(validEntries[0]!.id);
  }, [onSelect, selectedId, semanticHighlight, validEntries]);

  if (!parsed.ok) {
    return (
      <div
        className="architect-codex-draft-panel acd-invalid"
        data-testid="architect-codex-draft-panel"
        data-valid="false"
        data-save-blocked="true"
      >
        <div
          className="acd-invalid-banner"
          role="alert"
          data-testid="acd-invalid-state"
        >
          <IconAlertTriangle size={16} aria-hidden="true" />
          <div>
            <strong>Codex 草稿无效 — 保存已阻断</strong>
            <p>
              条目必须通过 ArchitectCodexEntriesSchema（仅 character / world_rule /
              cheat / glossary / secret）。hook 或未知 kind 不会被静默丢弃。
            </p>
            <pre className="acd-invalid-detail">{parsed.error}</pre>
          </div>
        </div>
      </div>
    );
  }

  const reviseActive = revisionLocked && semanticHighlight !== null;

  return (
    <div
      ref={rootRef}
      className={
        reviseActive
          ? "architect-codex-draft-panel acd-revise-active"
          : "architect-codex-draft-panel"
      }
      data-testid="architect-codex-draft-panel"
      data-valid="true"
      data-save-blocked="false"
      data-readonly={locked ? "true" : "false"}
      data-mode={locked ? "view" : "edit"}
      data-revision-locked={revisionLocked ? "true" : "false"}
      data-scroll-contract="wide-split"
    >
      <aside className="acd-list" aria-label="Codex 草稿列表">
        <div className="acd-list-head">
          <div className="acd-filter-row" aria-label="Codex 草稿筛选">
            {CATALOG_FILTERS.map((filter) => (
              <button
                key={filter.value}
                type="button"
                className={catalogFilter === filter.value ? "is-active" : undefined}
                aria-pressed={catalogFilter === filter.value}
                data-testid={`acd-filter-${filter.testId}`}
                onClick={() => setCatalogFilter(filter.value)}
              >
                {filter.label}
                {filter.value === "secret" && secretTasks.length > 0 ? (
                  <span
                    className="acd-chip-badge"
                    data-testid="acd-filter-secret-badge"
                    aria-label={`${secretTasks.length} 条秘密待确认`}
                  >
                    {secretTasks.length}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
        {catalogEntries.length === 0 ? (
          <div className="acd-empty">暂无 Codex 草稿条目</div>
        ) : (
          <ul className="acd-list-ul">
            {KIND_GROUP_ORDER.map((kind) => {
              const group = catalogEntries.filter((entry) => entry.kind === kind);
              if (group.length === 0) return null;
              const KindIcon = KIND_ICON[kind];
              return (
                <li key={kind} className="acd-kind-group">
                  <div
                    className="acd-kind-head"
                    data-kind={kind}
                    role="presentation"
                  >
                    <span className="acd-kind-ic" aria-hidden="true">
                      <KindIcon size={13} />
                    </span>
                    {KIND_LABEL[kind]}
                    <span className="acd-ct">{group.length}</span>
                  </div>
                  <ul className="acd-kind-items">
                    {group.map((entry) => {
                      const Icon = KIND_ICON[entry.kind];
                      const active = entry.id === selectedId;
                      return (
                        <li key={entry.id}>
                          <button
                            type="button"
                            className={active ? "acd-row on" : "acd-row"}
                            aria-current={active ? "true" : undefined}
                            data-testid={`acd-row-${entry.id}`}
                            data-kind={entry.kind}
                            data-codex-entry-id={entry.id}
                            onClick={() => onSelect(entry.id)}
                          >
                            <span className="acd-row-ic" aria-hidden="true">
                              <Icon size={13} />
                            </span>
                            <span className="acd-row-body">
                              <span className="acd-row-name">{entry.name}</span>
                              {entry.kind === "character" ? (
                                <span className="acd-row-summary">
                                  {characterRowSummary(entry)}
                                </span>
                              ) : null}
                            </span>
                            {entry.kind === "secret" && secretTaskByEntryId.has(entry.id) ? (
                              <span
                                className="acd-row-badge"
                                data-testid={`acd-row-badge-${entry.id}`}
                                aria-label="秘密待确认"
                              >
                                {secretTaskByEntryId.get(entry.id)!.reasons.length}
                              </span>
                            ) : null}
                            {isMajorCharacter(entry) ? (
                              <span className="acd-row-major" aria-label="主要角色">M</span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      {/* `codex-detail-panel` scopes the shared Codex skin (CodexDetail.css) */}
      <section
        className="acd-detail codex-detail-panel"
        aria-label="Codex 草稿编辑"
      >
        {!selected ? (
          <div className="acd-empty">选择左侧条目开始编辑</div>
        ) : (
          <div
            className="acd-detail-body"
            data-codex-entry-id={selected.id}
          >
            {/* header 抬出 fieldset：dhead 的 secret 作者确认按钮不能落入
             * fieldset[disabled] 的原生禁用范围（否则 view 态签署也被锁）。
             * data-codex-entry-id 留在 wrapper 上，semantic-marker 选择器不变。 */}
            <header className="dhead">
              <div className="davatar" aria-hidden="true">
                {selected.kind === "character"
                  ? (selected.name.trim().charAt(0) || "?")
                  : (() => {
                      const HeadIcon = KIND_ICON[selected.kind];
                      return <HeadIcon size={16} />;
                    })()}
              </div>
              <div className="dtitle">
                <div className="acd-entry-name" data-semantic-field="name">
                  <input
                    className="nameinput"
                    aria-label="词条名称"
                    data-testid="acd-name-input"
                    aria-invalid={nameError ? true : undefined}
                    value={localName}
                    readOnly={locked}
                    disabled={locked}
                    onChange={(e) => onNameInput(e.currentTarget.value)}
                  />
                </div>
                <div className="row2">
                  <span className="kindbadge" data-testid="acd-kind-badge">
                    {selected.kind.toUpperCase()}
                  </span>
                  <span className="verbadge">
                    {entrySubtitle(selected)}
                    {isMajorCharacter(selected) ? (
                      <>
                        {" · "}
                        <span className="acd-major-badge">MAJOR</span>
                      </>
                    ) : null}
                  </span>
                </div>
              </div>
              {selected.kind === "secret" ? (
                <button
                  type="button"
                  data-testid="secret-author-approved"
                  className={`aw-btn secret-approve-btn${selected.data.authorApproved ? " is-approved" : ""}`}
                  disabled={
                    revisionLocked ||
                    (locked && !onSecretApprove) ||
                    (!canApproveSecret(selected.data) &&
                      !selected.data.authorApproved)
                  }
                  aria-pressed={selected.data.authorApproved}
                  title={secretApprovalValidation(selected.data).message}
                  onClick={() => {
                    if (selected.kind !== "secret") return;
                    const want = !selected.data.authorApproved;
                    if (want && !canApproveSecret(selected.data)) return;
                    if (locked) {
                      // view 态：就地签署通道，不进编辑态
                      if (!revisionLocked && onSecretApprove) {
                        onSecretApprove(selected.id, want);
                      }
                      return;
                    }
                    patchData({ ...selected.data, authorApproved: want });
                  }}
                >
                  {selected.data.authorApproved ? (
                    <>
                      <IconCheck size={13} aria-hidden="true" />
                      已作者确认
                    </>
                  ) : (
                    "作者确认"
                  )}
                </button>
              ) : null}
            </header>
            <fieldset
              className="acd-detail-fieldset"
              disabled={locked}
              data-testid="acd-detail-fieldset"
            >
            {nameError ? (
              <p
                className="acd-name-validation"
                role="status"
                data-testid="acd-name-validation"
                data-ok="false"
              >
                {nameError}
              </p>
            ) : null}

            {selected.kind === "character" ? (
              <>
                <CharacterDraftAdapter
                  data={selected.data}
                  onChange={formOnChange}
                  showLegacyRoleContent={
                    // 迁移遗留块只属于迁移来源且确有遗留内容的条目；
                    // architect 生成或 migrated-but-empty 一律不渲染。
                    selected.source === "migrated"
                    && (selected.data.legacyRoleContent ?? "").trim().length > 0
                  }
                />
                {/* Envelope metadata follows the generated character
                 * structure, so the first viewport proves the character data
                 * actually arrived before showing editorial notes. */}
                <EntryEnvelopeFields
                  tags={selected.tags ?? []}
                  description={selected.description ?? ""}
                  notes={selected.notes ?? ""}
                  onPatch={patchTopLevel}
                />
              </>
            ) : selected.kind === "world_rule" ? (
              <>
                <WorldRuleForm data={selected.data} onChange={formOnChange} />
                <EntryEnvelopeFields
                  tags={selected.tags ?? []}
                  description={selected.description ?? ""}
                  notes={selected.notes ?? ""}
                  onPatch={patchTopLevel}
                />
              </>
            ) : selected.kind === "cheat" ? (
              <>
                <CheatForm data={selected.data} onChange={formOnChange} />
                <EntryEnvelopeFields
                  tags={selected.tags ?? []}
                  description={selected.description ?? ""}
                  notes={selected.notes ?? ""}
                  onPatch={patchTopLevel}
                />
              </>
            ) : selected.kind === "glossary" ? (
              <>
                <GlossaryForm data={selected.data} onChange={formOnChange} />
                <EntryEnvelopeFields
                  tags={selected.tags ?? []}
                  description={selected.description ?? ""}
                  notes={selected.notes ?? ""}
                  onPatch={patchTopLevel}
                />
              </>
            ) : selected.kind === "secret" ? (
              <>
                {/* 信封字段置前（secret 定制：先看到标签/描述，再读草稿，
                 * 备注拖到最后） */}
                <EntryEnvelopeFields
                  tags={selected.tags ?? []}
                  description={selected.description ?? ""}
                  notes={selected.notes ?? ""}
                  onPatch={patchTopLevel}
                  notesPlacement="end"
                />
                <div className="block block-secret">
                  <div className="block-h">
                    <span className="ic" aria-hidden="true">
                      <IconLock size={15} />
                    </span>
                    <h5>秘密草稿</h5>
                  </div>
                  <div className="block-b">
                    <SecretDraftForm
                      data={selected.data}
                      onChange={formOnChange}
                      readOnly={false}
                      disabled={false}
                    />
                  </div>
                </div>
                <div className="block block-notes">
                  <div className="block-h">
                    <span className="ic" aria-hidden="true">
                      <IconFileText size={15} />
                    </span>
                    <h5>备注</h5>
                  </div>
                  <div className="block-b">
                    <EntryNotesField
                      notes={selected.notes ?? ""}
                      onPatch={patchTopLevel}
                    />
                  </div>
                </div>
              </>
            ) : null}
            </fieldset>
          </div>
        )}
      </section>
      {markerSlot !== null &&
      markerPresentation != null &&
      markerPresentation.entryId === selectedId
        ? createPortal(markerPresentation.card, markerSlot)
        : null}
    </div>
  );
}

/** Throws when entries fail ArchitectCodexEntriesSchema (fail-closed). */
export function assertArchitectCodexEntries(
  entries: unknown,
): ArchitectCodexEntries {
  const parsed = parseArchitectCodexEntries(entries);
  if (!parsed.ok) {
    throw new Error(`ArchitectCodexEntries rejected: ${parsed.error}`);
  }
  return parsed.entries;
}
