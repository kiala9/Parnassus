import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArchitectCodexEntriesSchema,
  type ArchitectCodexEntries,
  type ArchitectCodexKind,
  type CharacterCodexEntry,
} from "@muses/writing-contracts";
import {
  IconAlertTriangle,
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
import { SecretDraftForm } from "./SecretDraftForm.js";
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
  /**
   * Local editor gate for Workshop save/audit.
   * Blank/invalid local name → `{ unpersisted: true, serializable: false }`.
   * Valid emit / selection·entries reset / locked → `{ unpersisted: false, serializable: true }`.
   */
  readonly onLocalEditorStateChange?: (
    state: ArchitectCodexLocalEditorState,
  ) => void;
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

/** Top-level scalar patch (description/notes) — envelope keys preserved. */
function replaceEntryTopLevel(
  entries: ArchitectCodexEntries,
  id: string,
  partial: { description?: string; notes?: string },
): ArchitectCodexEntries {
  return entries.map((entry) =>
    entry.id === id ? ({ ...entry, ...partial } as DraftEntry) : entry,
  );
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
 * Visible top-level description/notes editors. Their `.field` wrappers are
 * the real semantic hosts for marker locate — no hidden spans anywhere.
 */
function CharacterTopLevelFields({
  description,
  notes,
  onPatch,
}: {
  readonly description: string;
  readonly notes: string;
  readonly onPatch: (partial: { description?: string; notes?: string }) => void;
}) {
  return (
    <div className="block" data-testid="acd-top-level-fields">
      <div className="block-h">
        <span className="ic" aria-hidden="true">
          <IconFileText size={15} />
        </span>
        <h5>描述 · 备注</h5>
      </div>
      <div className="block-b">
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
  onLocalEditorStateChange,
}: ArchitectCodexDraftPanelProps) {
  const locked = readOnly || disabled || revisionLocked;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const parsed = useMemo(() => parseArchitectCodexEntries(entries), [entries]);
  const validEntries = parsed.ok ? parsed.entries : null;

  const selected = useMemo(() => {
    if (!validEntries) return null;
    return validEntries.find((entry) => entry.id === selectedId) ?? null;
  }, [validEntries, selectedId]);

  const [localName, setLocalName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  /** True only while the user is mid-edit with a divergent/invalid local name. */
  const [nameDraftActive, setNameDraftActive] = useState(false);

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
  // host, then scroll it into view. The panel owns no nested scroll
  // (`data-scroll-contract="none"`), so a nearest scroll only moves the
  // outer Workshop canvas. Effect keys on primitives — parent may build the
  // highlight object inline; only a nonce bump re-triggers the locate.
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
    const escape =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape
        : (value: string) => value.replace(/["\\]/gu, "\\$&");
    const selector =
      `[data-codex-entry-id="${escape(entryId)}"]` +
      ` [data-semantic-field="${escape(field)}"]`;
    const el = root.querySelector<HTMLElement>(selector);
    if (!el) return;
    el.classList.add("is-semantic-target");
    const reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
    return () => {
      el.classList.remove("is-semantic-target");
    };
  }, [highlightEntryId, highlightField, highlightNonce, selectedId, onSelect]);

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
    (partial: { description?: string; notes?: string }) => {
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
      data-revision-locked={revisionLocked ? "true" : "false"}
      data-scroll-contract="none"
    >
      <aside className="acd-list" aria-label="Codex 草稿列表">
        {parsed.entries.length === 0 ? (
          <div className="acd-empty">暂无 Codex 草稿条目</div>
        ) : (
          <ul className="acd-list-ul">
            {KIND_GROUP_ORDER.map((kind) => {
              const group = parsed.entries.filter((entry) => entry.kind === kind);
              if (group.length === 0) return null;
              return (
                <li key={kind} className="acd-kind-group">
                  <div
                    className="acd-kind-head"
                    data-kind={kind}
                    role="presentation"
                  >
                    {KIND_LABEL[kind]} {kind} · {group.length}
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
                            {entry.kind === "character" ? (
                              <span className="acd-avatar" aria-hidden>
                                {entry.name.trim().charAt(0) || "?"}
                              </span>
                            ) : (
                              <span className="acd-row-ic" aria-hidden="true">
                                <Icon size={14} />
                              </span>
                            )}
                            <span className="acd-row-body">
                              <span className="acd-row-name">{entry.name}</span>
                              {entry.kind === "character" ? (
                                <span className="acd-row-summary">
                                  {characterRowSummary(entry)}
                                </span>
                              ) : (
                                <span className="acd-row-kind">
                                  {KIND_LABEL[entry.kind]} · {entry.kind}
                                </span>
                              )}
                            </span>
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

      {/* `codex-detail-panel` scopes CodexDetail.css for reused kind forms */}
      <section
        className="acd-detail codex-detail-panel"
        aria-label="Codex 草稿编辑"
      >
        {!selected ? (
          <div className="acd-empty">选择左侧条目开始编辑</div>
        ) : (
          <fieldset
            className="acd-detail-fieldset"
            disabled={locked}
            data-testid="acd-detail-fieldset"
            data-codex-entry-id={selected.id}
          >
            <header className="acd-detail-head">
              <input
                className="acd-name-input"
                aria-label="词条名称"
                data-testid="acd-name-input"
                data-semantic-field="name"
                aria-invalid={nameError ? true : undefined}
                value={localName}
                readOnly={locked}
                disabled={locked}
                onChange={(e) => onNameInput(e.currentTarget.value)}
              />
              <span className="acd-kind-badge" data-testid="acd-kind-badge">
                {selected.kind}
              </span>
              <span
                className="acd-id acd-entry-id-pill"
                data-testid="acd-entry-id"
                title={selected.id}
              >
                {selected.id}
              </span>
            </header>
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
                {/* Secondary entry metadata follows the generated character
                 * structure, so the first viewport proves the character data
                 * actually arrived before showing editorial notes. */}
                <CharacterTopLevelFields
                  description={selected.description ?? ""}
                  notes={selected.notes ?? ""}
                  onPatch={patchTopLevel}
                />
              </>
            ) : null}
            {selected.kind === "world_rule" ? (
              <WorldRuleForm data={selected.data} onChange={formOnChange} />
            ) : null}
            {selected.kind === "cheat" ? (
              <CheatForm data={selected.data} onChange={formOnChange} />
            ) : null}
            {selected.kind === "glossary" ? (
              <GlossaryForm data={selected.data} onChange={formOnChange} />
            ) : null}
            {selected.kind === "secret" ? (
              <SecretDraftForm
                data={selected.data}
                onChange={formOnChange}
                readOnly={locked}
                disabled={locked}
              />
            ) : null}
          </fieldset>
        )}
      </section>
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
