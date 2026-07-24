import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { SecretDraftForm } from "./SecretDraftForm.js";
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
 * One visible MarkerIssueCard placed beside a real Character Codex field.
 * The panel receives this from SectionPanel so it does not reproduce marker
 * state or Reviser actions locally.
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

type CatalogFilter = "all" | "character" | "world_rule";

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

function displayValue(value: string | undefined, fallback = "未填写"): string {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : fallback;
}

function ReadOnlyTagRow({
  values,
  empty = "未填写",
  tone = "default",
}: {
  readonly values: readonly string[];
  readonly empty?: string;
  readonly tone?: "default" | "hard" | "muted";
}) {
  const visible = values.filter((value) => value.trim().length > 0);
  if (visible.length === 0) {
    return <span className="acd-read-empty">{empty}</span>;
  }
  return (
    <div className={`acd-read-tags acd-read-tags-${tone}`}>
      {visible.map((value, index) => (
        <span key={`${value}-${index}`} className="acd-read-tag">{value}</span>
      ))}
    </div>
  );
}

function ReadOnlyField({
  label,
  value,
  semanticField,
  markerPresentation,
  className = "",
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly semanticField?: string;
  readonly markerPresentation?: ArchitectCodexMarkerPresentation | null | undefined;
  readonly className?: string;
}) {
  const hasMarker = semanticField !== undefined
    && markerPresentation?.field === semanticField;
  return (
    <section
      className={[
        "acd-read-field",
        className,
        hasMarker ? "is-semantic-target acd-read-field-marker" : "",
      ].filter(Boolean).join(" ")}
      {...(semanticField ? { "data-semantic-field": semanticField } : {})}
      {...(hasMarker ? { "data-marker-issue-id": markerPresentation?.issueId } : {})}
    >
      <span className="acd-read-label">{label}</span>
      <p>{displayValue(value)}</p>
      {hasMarker ? (
        <div className="acd-marker-card-slot">{markerPresentation?.card}</div>
      ) : null}
    </section>
  );
}

function ReadOnlyCharacterEntry({
  entry,
  markerPresentation,
}: {
  readonly entry: DraftCharacterEntry;
  readonly markerPresentation?: ArchitectCodexMarkerPresentation | null | undefined;
}) {
  const { data } = entry;
  const motivation = data.motivation;
  const voice = data.voice;
  const growth = data.growthArc;
  return (
    <div className="acd-read-entry acd-read-character">
      <section className="acd-read-block">
        <div className="acd-read-block-head">
          <h3>叙事锚点</h3>
          <span>canonical facts</span>
        </div>
        <div className="acd-anchor-grid">
          <ReadOnlyField
            label="角色"
            value={ROLE_LABEL[data.role]}
            semanticField="data.role"
            markerPresentation={markerPresentation}
          />
          <ReadOnlyField
            label="当前位置"
            value={data.currentLocation}
            semanticField="data.currentLocation"
            markerPresentation={markerPresentation}
          />
          <ReadOnlyField
            label="当前状态"
            value={data.currentState}
            semanticField="data.currentState"
            markerPresentation={markerPresentation}
            className="acd-current-state"
          />
        </div>
      </section>

      <section className="acd-read-block">
        <div className="acd-read-block-head">
          <h3>角色核心</h3>
          <span>contrast / motivation</span>
        </div>
        <ReadOnlyField
          label="反差细节"
          value={data.contrastDetail}
          semanticField="data.contrastDetail"
          markerPresentation={markerPresentation}
          className="acd-read-prose"
        />
        <div className="acd-voice-grid">
          <ReadOnlyField
            label="表层动机"
            value={motivation?.surface}
            className="acd-read-prose"
          />
          <ReadOnlyField
            label="隐藏动机"
            value={motivation?.hidden}
            className="acd-read-prose"
          />
        </div>
      </section>

      <section className="acd-read-block">
        <div className="acd-read-block-head">
          <h3>行为硬约束</h3>
          <span>writer hard rules</span>
        </div>
        {/* Display only — array fields are not CODEX_CHARACTER_SEMANTIC_FIELDS. */}
        <div className="acd-read-field">
          <ReadOnlyTagRow values={data.behavioralConstraints} tone="hard" />
        </div>
      </section>

      <section className="acd-read-block">
        <div className="acd-read-block-head">
          <h3>声线与成长</h3>
          <span>voice / arc</span>
        </div>
        <div className="acd-voice-grid">
          <div className="acd-read-field">
            <span className="acd-read-label">语音指纹</span>
            <ReadOnlyTagRow
              values={[
                ...(voice?.catchphrases ?? []),
                ...(voice?.dialectHints ?? []),
              ]}
              empty="未填写语音指纹"
            />
          </div>
          <div className="acd-read-field">
            <span className="acd-read-label">盲点 / 允许的小动作</span>
            <ReadOnlyTagRow
              values={[
                ...(data.blindSpots ?? []),
                ...(data.quirkAllowlist ?? []),
                ...(data.signatureTics ?? []),
              ]}
              empty="未填写行为边界"
              tone="muted"
            />
          </div>
        </div>
        <div className="acd-growth-stage">
          <span className="acd-growth-stage-label">当前阶段</span>
          <p>{displayValue(growth?.currentStage, "未填写成长阶段")}</p>
        </div>
        {growth?.initialFlaw ? (
          <p className="acd-growth-note">起点缺陷 · {growth.initialFlaw}</p>
        ) : null}
      </section>

      <section className="acd-read-block acd-read-meta-block">
        <div className="acd-read-block-head">
          <h3>描述 · 备注</h3>
          <span>entry metadata</span>
        </div>
        <ReadOnlyField
          label="描述"
          value={entry.description}
          semanticField="description"
          markerPresentation={markerPresentation}
          className="acd-read-prose"
        />
        <ReadOnlyField
          label="备注"
          value={entry.notes}
          semanticField="notes"
          markerPresentation={markerPresentation}
          className="acd-read-prose"
        />
        {/* Always host legacyRoleContent so marker/reviser can land when present. */}
        <ReadOnlyField
          label="迁移遗留 · 只读兜底"
          value={data.legacyRoleContent}
          semanticField="data.legacyRoleContent"
          markerPresentation={markerPresentation}
          className="acd-read-prose"
        />
      </section>
    </div>
  );
}

function ReadOnlyGenericEntry({ entry }: { readonly entry: Exclude<DraftEntry, { kind: "character" }> }) {
  const data = entry.data as Record<string, unknown>;
  const rows = Object.entries(data).filter(([, value]) => value !== undefined);
  return (
    <div className="acd-read-entry acd-read-generic">
      <section className="acd-read-block">
        <div className="acd-read-block-head">
          <h3>定义</h3>
          <span>canonical entry</span>
        </div>
        <div className="acd-generic-grid">
          {rows.map(([key, value]) => (
            <div key={key} className="acd-read-field">
              <span className="acd-read-label">{key}</span>
              {Array.isArray(value) ? (
                <ReadOnlyTagRow values={value.filter((item): item is string => typeof item === "string")} />
              ) : (
                <p>{typeof value === "string" || typeof value === "number"
                  ? String(value)
                  : JSON.stringify(value)}</p>
              )}
            </div>
          ))}
        </div>
      </section>
      <section className="acd-read-block acd-read-meta-block">
        <div className="acd-read-block-head">
          <h3>描述 · 备注</h3>
          <span>entry metadata</span>
        </div>
        <ReadOnlyField label="描述" value={entry.description} className="acd-read-prose" />
        <ReadOnlyField label="备注" value={entry.notes} className="acd-read-prose" />
      </section>
    </div>
  );
}

function ReadOnlyEntryBoard({
  entry,
  markerPresentation,
}: {
  readonly entry: DraftEntry;
  readonly markerPresentation?: ArchitectCodexMarkerPresentation | null | undefined;
}) {
  return entry.kind === "character" ? (
    <ReadOnlyCharacterEntry entry={entry} markerPresentation={markerPresentation} />
  ) : (
    <ReadOnlyGenericEntry entry={entry} />
  );
}

function EntryFacts({ entry }: { readonly entry: DraftEntry }) {
  const facts = [
    { label: "ENTRY ID", value: entry.id, mono: true },
    { label: "类型", value: entry.kind.toUpperCase(), mono: true },
    ...(entry.kind === "character"
      ? [
          { label: "角色定位", value: ROLE_LABEL[entry.data.role], mono: false },
          {
            label: "当前位置",
            value: displayValue(entry.data.currentLocation),
            mono: false,
          },
          {
            label: "当前状态",
            value: displayValue(entry.data.currentState),
            mono: false,
          },
        ]
      : []),
    { label: "来源", value: entry.source?.toUpperCase() ?? "DRAFT", mono: true },
  ];
  const tags = entry.tags?.filter((tag) => tag.trim().length > 0) ?? [];

  return (
    <aside className="acd-facts" aria-label="条目基本信息" data-testid="acd-facts">
      <h3>基本信息</h3>
      <dl className="acd-fact-list">
        {facts.map((fact) => (
          <div key={fact.label} className="acd-fact-row">
            <dt>{fact.label}</dt>
            <dd
              className={[
                fact.mono ? "is-mono" : "",
                fact.label === "ENTRY ID" ? "acd-entry-id-value" : "",
              ].filter(Boolean).join(" ")}
              data-testid={fact.label === "ENTRY ID" ? "acd-entry-id" : undefined}
              title={fact.label === "ENTRY ID" ? entry.id : undefined}
            >
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>
      <section className="acd-fact-section">
        <h4>标签</h4>
        {tags.length > 0 ? (
          <div className="acd-fact-tags">
            {tags.map((tag) => (
              <span key={tag}>{tag}</span>
            ))}
          </div>
        ) : (
          <p className="acd-fact-empty">暂无标签</p>
        )}
      </section>
      <section className="acd-fact-section">
        <h4>备注</h4>
        <p className="acd-fact-note">
          {(entry.notes?.trim().length ?? 0) > 0 ? "已记录" : "—"}
        </p>
      </section>
    </aside>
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
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>("all");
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
  // Name marker must match both field and selected entry — a foreign entryId
  // must never decorate the current header.
  const nameMarkerActive =
    selected !== null
    && markerPresentation?.field === "name"
    && markerPresentation.entryId === selected.id;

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
          <p className="acd-list-kicker">Codex 草稿 · {parsed.entries.length}</p>
          <div className="acd-filter-row" aria-label="Codex 草稿筛选">
            <button
              type="button"
              className={catalogFilter === "all" ? "is-active" : undefined}
              aria-pressed={catalogFilter === "all"}
              data-testid="acd-filter-all"
              onClick={() => setCatalogFilter("all")}
            >
              全部
            </button>
            <button
              type="button"
              className={catalogFilter === "character" ? "is-active" : undefined}
              aria-pressed={catalogFilter === "character"}
              data-testid="acd-filter-character"
              onClick={() => setCatalogFilter("character")}
            >
              角色
            </button>
            <button
              type="button"
              className={catalogFilter === "world_rule" ? "is-active" : undefined}
              aria-pressed={catalogFilter === "world_rule"}
              data-testid="acd-filter-world-rule"
              onClick={() => setCatalogFilter("world_rule")}
            >
              规则
            </button>
          </div>
        </div>
        {catalogEntries.length === 0 ? (
          <div className="acd-empty">暂无 Codex 草稿条目</div>
        ) : (
          <ul className="acd-list-ul">
            {KIND_GROUP_ORDER.map((kind) => {
              const group = catalogEntries.filter((entry) => entry.kind === kind);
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
              <div className="acd-detail-identity">
                {locked ? (
                  <div
                    className={[
                      "acd-entry-name",
                      nameMarkerActive ? "is-semantic-target acd-read-field-marker" : "",
                    ].filter(Boolean).join(" ")}
                    data-testid="acd-name-output"
                    data-semantic-field="name"
                    {...(nameMarkerActive
                      ? { "data-marker-issue-id": markerPresentation!.issueId }
                      : {})}
                  >
                    <h2>{selected.name}</h2>
                    {nameMarkerActive ? (
                      <div className="acd-marker-card-slot">{markerPresentation!.card}</div>
                    ) : null}
                  </div>
                ) : (
                  <div
                    className={[
                      "acd-entry-name",
                      nameMarkerActive ? "acd-read-field-marker" : "",
                    ].filter(Boolean).join(" ")}
                    {...(nameMarkerActive
                      ? { "data-marker-issue-id": markerPresentation!.issueId }
                      : {})}
                  >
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
                    {nameMarkerActive ? (
                      <div className="acd-marker-card-slot">{markerPresentation!.card}</div>
                    ) : null}
                  </div>
                )}
                <p className="acd-entry-subtitle">
                  <span data-testid="acd-kind-badge">{selected.kind.toUpperCase()}</span>
                  <span aria-hidden="true">·</span>
                  <span>{entrySubtitle(selected)}</span>
                  {isMajorCharacter(selected) ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="acd-major-badge">MAJOR</span>
                    </>
                  ) : null}
                </p>
              </div>
              <div className="acd-detail-status" aria-label={locked ? "阅读态" : "编辑态"}>
                <IconCheck size={14} aria-hidden="true" />
                <span>{locked ? "阅读态" : "编辑态"}</span>
              </div>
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

            <div className="acd-detail-layout">
              <div className="acd-detail-document">
                {locked ? (
                  <ReadOnlyEntryBoard
                    entry={selected}
                    markerPresentation={markerPresentation?.entryId === selected.id
                      ? markerPresentation
                      : null}
                  />
                ) : selected.kind === "character" ? (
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
                ) : selected.kind === "world_rule" ? (
                  <WorldRuleForm data={selected.data} onChange={formOnChange} />
                ) : selected.kind === "cheat" ? (
                  <CheatForm data={selected.data} onChange={formOnChange} />
                ) : selected.kind === "glossary" ? (
                  <GlossaryForm data={selected.data} onChange={formOnChange} />
                ) : selected.kind === "secret" ? (
                  <SecretDraftForm
                    data={selected.data}
                    onChange={formOnChange}
                    readOnly={false}
                    disabled={false}
                  />
                ) : null}
              </div>
              <EntryFacts entry={selected} />
            </div>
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
