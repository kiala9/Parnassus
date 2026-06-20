import { useCallback } from "react";
import type { CheatCodexEntry } from "@muses/writing-contracts";
import { IconSparkle, IconActivity } from "../../../icons.js";
import { ChipList } from "./fields/ChipList.js";

const CHEAT_TYPES = [
  { value: "system", label: "system · 系统" },
  { value: "innate", label: "innate · 先天" },
  { value: "acquired", label: "acquired · 后天" },
  { value: "bestowed", label: "bestowed · 赐福" },
] as const;

export interface CheatFormProps {
  readonly data: CheatCodexEntry["data"];
  readonly onChange: (data: CheatCodexEntry["data"]) => void;
}

export function CheatForm({ data, onChange }: CheatFormProps) {
  const set = useCallback(
    (next: Partial<CheatCodexEntry["data"]>) => {
      onChange({ ...data, ...next });
    },
    [data, onChange],
  );

  return (
    <div className="cheat-form">
      <div className="row-2" style={{ marginBottom: 13 }}>
        <div className="field" style={{ marginTop: 0 }}>
          <label className="label">
            类型 <span className="fp">cheatType</span>
          </label>
          <select
            className="inp sel"
            aria-label="金手指类型"
            value={data.cheatType}
            onChange={(e) => set({ cheatType: e.target.value as CheatCodexEntry["data"]["cheatType"] })}
            data-testid="cheat-type-select"
          >
            {CHEAT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ marginTop: 0 }}>
          <label className="label">
            上限等级 <span className="fp">maxLevel</span>
          </label>
          <input
            className="inp"
            type="number"
            min={1}
            aria-label="上限等级"
            value={data.maxLevel}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n) && n >= 1) set({ maxLevel: n });
            }}
          />
        </div>
      </div>

      <div className="splitwrap">
        <div className="splitcard def">
          <div className="sc-h">
            <IconSparkle size={14} /> 定义（蓝图）· Codex
          </div>
          <ChipList
            label="abilities[]"
            values={data.abilities}
            onChange={(v) => set({ abilities: v })}
          />
          <ChipList
            label="usageConstraints[]"
            values={data.usageConstraints}
            onChange={(v) => set({ usageConstraints: v })}
          />
          <ChipList
            label="sideEffects[]"
            values={data.sideEffects ?? []}
            onChange={(v) => set({ sideEffects: v })}
          />
        </div>

        <div className="splitcard progress">
          <div className="sc-h">
            <IconActivity size={14} /> 进度（随章变）· RuntimeState
          </div>
          <div className="kv">
            <span className="k">currentLevel</span>
            <span className="v">—</span>
          </div>
          <div className="kv">
            <span className="k">lastUsedChapter</span>
            <span className="v">—</span>
          </div>
          <p className="readnote">
            只读 · 由 pipeline / reconciler 每章写入。
            <br />
            <b>决策③</b>：进度不进 book-level Codex。
          </p>
        </div>
      </div>
    </div>
  );
}
