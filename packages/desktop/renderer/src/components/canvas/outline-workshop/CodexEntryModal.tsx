// CodexEntryModal.tsx
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CodexEntry, CodexEntryInput, CharacterCodexEntry,
  WorldRuleCodexEntry, CheatCodexEntry, GlossaryCodexEntry,
} from "@muses/writing-contracts";
import { useCodex } from "./hooks/useCodex.js";
import { useFocusTrap } from "../../../hooks/use-focus-trap.js";
import { IconX } from "../../icons.js";
import {
  registerWorkshopDirtyGuard, runWorkshopDirtyGuard,
} from "./workshop-dirty-registry.js";
import "./CodexEntryModal.css";

type CharacterData = CharacterCodexEntry["data"];
type WorldRuleData = WorldRuleCodexEntry["data"];
type CheatData = CheatCodexEntry["data"];
type GlossaryData = GlossaryCodexEntry["data"];

function toCodexEntryInput(entry: CodexEntry): CodexEntryInput {
  const input = { ...entry } as unknown as CodexEntryInput & { id?: string };
  if (!input.id?.trim()) delete input.id;
  return input;
}

interface Props {
  bookId: string;
  entry: CodexEntry | null; // null = new entry
  onClose: () => void;
}

export function CodexEntryModal({ bookId, entry, onClose }: Props) {
  const { upsert } = useCodex(bookId);
  const [draft, setDraft] = useState<CodexEntry | null>(entry);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef);

  useEffect(() => {
    return registerWorkshopDirtyGuard(() =>
      !dirtyRef.current ? true : window.confirm("放弃未保存的 Codex 修改？"),
    );
  }, []);

  const attemptClose = useCallback(async () => {
    if (await runWorkshopDirtyGuard()) onClose();
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void attemptClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [attemptClose]);

  const patch = useCallback((next: Partial<CodexEntry>) => {
    setDraft((d) => (d ? ({ ...d, ...next } as CodexEntry) : d));
    setDirty(true);
  }, []);

  const save = useCallback(async () => {
    if (!draft) return;
    const input = toCodexEntryInput(draft);
    await upsert(input);
    setDirty(false);
    onClose();
  }, [draft, upsert, onClose]);

  if (!draft) return null;

  return (
    <div className="codex-modal-overlay" onClick={() => void attemptClose()}>
      <div
        ref={modalRef}
        className="codex-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`${draft.name} · ${draft.kind}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="codex-modal-h">
          <input
            className="codex-name"
            value={draft.name}
            onChange={(e) => patch({ name: e.target.value })}
            aria-label="名称"
          />
          <span className="codex-kind-badge">{draft.kind}</span>
        </header>

        <div className="codex-modal-b">
          {draft.kind === "character" && (
            <CharacterForm
              data={draft.data}
              onChange={(data) => patch({ data } as Partial<CodexEntry>)}
            />
          )}
          {draft.kind === "world_rule" && (
            <WorldRuleForm data={draft.data} onChange={(data) => patch({ data } as Partial<CodexEntry>)} />
          )}
          {draft.kind === "cheat" && (
            <CheatForm data={draft.data} onChange={(data) => patch({ data } as Partial<CodexEntry>)} />
          )}
          {draft.kind === "glossary" && (
            <GlossaryForm data={draft.data} onChange={(data) => patch({ data } as Partial<CodexEntry>)} />
          )}
        </div>

        <footer className="codex-modal-f">
          <button type="button" className="btn-ghost" onClick={() => void attemptClose()}>
            关闭
          </button>
          {window.muses?.codex && (
            <button type="button" className="btn-primary" onClick={() => void save()}>
              保存
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

export function Chips({
  label, values, tone, onChange,
}: {
  label: string; values: string[]; tone?: "danger" | "warn" | "default";
  onChange: (v: string[]) => void;
}) {
  const [text, setText] = useState("");
  return (
    <div className="codex-field">
      <label className="codex-field-l">{label}</label>
      <div className="codex-chips">
        {values.map((v, i) => (
          <span key={`${v}-${i}`} className={`chip chip-${tone ?? "default"}`}>
            {v}
            <button type="button" aria-label={`移除 ${v}`} onClick={() => onChange(values.filter((_, j) => j !== i))}><IconX size={14} /></button>
          </span>
        ))}
        <input
          className="codex-chip-input"
          value={text}
          placeholder="+ 添加"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text.trim()) {
              onChange([...values, text.trim()]);
              setText("");
            }
          }}
        />
      </div>
    </div>
  );
}

function CharacterForm({
  data, onChange,
}: { data: CharacterData; onChange: (d: CharacterData) => void }) {
  const set = (next: Partial<CharacterData>) => onChange({ ...data, ...next });
  return (
    <>
      <div className="codex-motiv">
        <div className="codex-card codex-card-surface">
          <div className="codex-card-h">表层借口 · surface</div>
          <textarea
            value={data.motivation?.surface ?? ""}
            onChange={(e) => set({ motivation: { surface: e.target.value, hidden: data.motivation?.hidden ?? "" } })}
          />
        </div>
        <div className="codex-card codex-card-hidden">
          <div className="codex-card-h">里层私欲 · hidden</div>
          <textarea
            value={data.motivation?.hidden ?? ""}
            onChange={(e) => set({ motivation: { surface: data.motivation?.surface ?? "", hidden: e.target.value } })}
          />
        </div>
      </div>

      <Chips label="弱点" tone="danger" values={data.weaknesses ?? []} onChange={(v) => set({ weaknesses: v })} />
      <Chips label="信息盲区" tone="warn" values={data.blindSpots ?? []} onChange={(v) => set({ blindSpots: v })} />
      <Chips label="口癖白名单" values={data.quirkAllowlist ?? []} onChange={(v) => set({ quirkAllowlist: v })} />
      <Chips
        label="禁用词 · auditor OOC"
        tone="danger"
        values={data.voice?.forbiddenWords ?? []}
        onChange={(v) => set({ voice: { ...data.voice, forbiddenWords: v } })}
      />
    </>
  );
}

function WorldRuleForm({ data, onChange }: { data: WorldRuleData; onChange: (d: WorldRuleData) => void }) {
  const set = (n: Partial<WorldRuleData>) => onChange({ ...data, ...n });
  return (
    <>
      <div className="codex-meta-row">
        <span className="codex-meta">ruleType: {data.ruleType}</span>
        <span className="codex-meta">scope: {data.scope}</span>
      </div>
      <div className="codex-constraint">
        <div className="codex-constraint-h">硬约束 · constraints[]</div>
        <ul>
          {data.constraints.map((c, i) => (
            <li key={i}>
              <input
                value={c}
                onChange={(e) => set({ constraints: data.constraints.map((x, j) => (j === i ? e.target.value : x)) })}
              />
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => set({ constraints: [...data.constraints, ""] })}>+ 约束</button>
      </div>
      <Chips label="禁用能力" tone="danger" values={data.forbiddenAbilities ?? []} onChange={(v) => set({ forbiddenAbilities: v })} />
    </>
  );
}

function CheatForm({ data, onChange }: { data: CheatData; onChange: (d: CheatData) => void }) {
  const set = (n: Partial<CheatData>) => onChange({ ...data, ...n });
  return (
    <div className="codex-cheat-split">
      <div className="codex-card codex-card-def">
        <div className="codex-card-h">定义（蓝图） · Codex</div>
        <label>maxLevel
          <input type="number" value={data.maxLevel}
            onChange={(e) => set({ maxLevel: Number(e.target.value) })} />
        </label>
        <Chips label="abilities[]" values={data.abilities} onChange={(v) => set({ abilities: v })} />
        <Chips label="usageConstraints[]" values={data.usageConstraints} onChange={(v) => set({ usageConstraints: v })} />
      </div>
      <div className="codex-card codex-card-progress">
        <div className="codex-card-h">进度（随章变） · RuntimeState</div>
        <p className="codex-readonly-note">只读 · 由 pipeline / reconciler 每章写入（决策③：进度不进 Codex）</p>
      </div>
    </div>
  );
}

function GlossaryForm({
  data, onChange,
}: { data: GlossaryData; onChange: (d: GlossaryData) => void }) {
  const rows = Object.entries(data.fields);
  const setVal = (k: string, v: string) => onChange({ fields: { ...data.fields, [k]: v } });
  const [nk, setNk] = useState("");
  return (
    <div className="codex-gloss">
      {rows.map(([k, v]) => (
        <div className="codex-grow" key={k}>
          <span className="codex-gk">{k}</span>
          <input className="codex-gv" value={v} onChange={(e) => setVal(k, e.target.value)} />
        </div>
      ))}
      <div className="codex-grow">
        <input className="codex-gk" placeholder="+ 新键" value={nk} onChange={(e) => setNk(e.target.value)} />
        <input
          className="codex-gv"
          placeholder="值"
          onKeyDown={(e) => {
            if (e.key === "Enter" && nk.trim()) { setVal(nk.trim(), (e.target as HTMLInputElement).value); setNk(""); }
          }}
        />
      </div>
    </div>
  );
}
