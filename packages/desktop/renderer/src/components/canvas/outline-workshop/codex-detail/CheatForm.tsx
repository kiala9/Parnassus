import { useCallback } from "react";
import type { ReactNode } from "react";
import type { CheatCodexEntry } from "@muses/writing-contracts";
import { IconSparkle, IconActivity } from "../../../icons.js";
import { ChipList } from "./fields/ChipList.js";

const CHEAT_TYPES = [
  { value: "system", label: "系统 system" },
  { value: "innate", label: "先天 innate" },
  { value: "acquired", label: "后天 acquired" },
  { value: "bestowed", label: "赐福 bestowed" },
] as const;

/**
 * 能力文本约定：`能力描述（V阶段）`，如「构建魔力预警/检测装置（V2）」、
 * 「…（V3-V4）」；当前已掌握的标「（当前）」。解析仅作用于展示，存储文本不变。
 */
function renderAbilityChip(value: string): ReactNode {
  const match = value.match(/^(.*\S)\s*[（(]([^（）()]+)[）)]\s*$/u);
  if (match) {
    const stage = match[2]!.trim();
    if (stage === "当前" || /^V\d/i.test(stage)) {
      const isCurrent = stage === "当前";
      return (
        <>
          <span>{match[1]}</span>
          <span className={isCurrent ? "ability-stage ability-stage-current" : "ability-stage"}>
            {stage}
          </span>
        </>
      );
    }
  }
  return value;
}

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
      {/* 定义（蓝图）置前：能力/使用约束/副作用，中文组标签 + 语义分色 */}
      <div className="cheat-def">
        <div className="sc-h">
          <IconSparkle size={14} aria-hidden="true" /> 定义（蓝图）
        </div>
        <ChipList
          label="能力"
          tone="positive"
          values={data.abilities}
          onChange={(v) => set({ abilities: v })}
          renderValue={renderAbilityChip}
        />
        <p className="readnote">
          随剧情演进的能力：以（V1）（V3-V4）标注解锁卷段，（当前）为已掌握。
        </p>
        <ChipList
          label="使用约束"
          tone="warn"
          values={data.usageConstraints}
          onChange={(v) => set({ usageConstraints: v })}
        />
        <ChipList
          label="副作用"
          tone="danger"
          values={data.sideEffects ?? []}
          onChange={(v) => set({ sideEffects: v })}
        />
      </div>

      <div className="row-2" style={{ marginBottom: 13 }}>
        <div className="field" style={{ marginTop: 0 }}>
          <label className="label">
            类型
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
            上限等级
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

      {/* 进度（随章变）：只读运行时状态，置于最后 */}
      <div className="cheat-progress">
        <div className="sc-h">
          <IconActivity size={14} aria-hidden="true" /> 进度（随章变）· 只读
        </div>
        <div className="kv">
          <span className="k">当前等级</span>
          <span className="v">—</span>
        </div>
        <div className="kv">
          <span className="k">最近使用章节</span>
          <span className="v">—</span>
        </div>
        <p className="readnote">
          由 pipeline / reconciler 每章写入；进度不进 book-level Codex（决策③）。
        </p>
      </div>
    </div>
  );
}
