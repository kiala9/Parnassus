import { useCallback } from "react";
import type { WorldRuleCodexEntry } from "@muses/writing-contracts";
import { IconPlus, IconX } from "../../../icons.js";
import { ChipList } from "./fields/ChipList.js";

type WorldRuleData = WorldRuleCodexEntry["data"];

const RULE_TYPES: WorldRuleData["ruleType"][] = [
  "power_ceiling",
  "cost_rule",
  "prohibition",
  "genre_contract",
  "general",
];

const SCOPES: WorldRuleData["scope"][] = [
  "universal",
  "regional",
  "factional",
];

export interface WorldRuleFormProps {
  readonly data: WorldRuleData;
  readonly onChange: (data: WorldRuleData) => void;
}

export function WorldRuleForm({ data, onChange }: WorldRuleFormProps) {
  const patch = useCallback(
    (next: Partial<WorldRuleData>) => {
      onChange({ ...data, ...next });
    },
    [data, onChange],
  );

  const addConstraint = useCallback(() => {
    patch({ constraints: [...data.constraints, ""] });
  }, [data.constraints, patch]);

  const removeConstraint = useCallback(
    (index: number) => {
      patch({
        constraints: data.constraints.filter((_, i) => i !== index),
      });
    },
    [data.constraints, patch],
  );

  const updateConstraint = useCallback(
    (index: number, value: string) => {
      const next = [...data.constraints];
      next[index] = value;
      patch({ constraints: next });
    },
    [data.constraints, patch],
  );

  return (
    <div className="world-rule-form">
      <div className="row-2">
        <div className="field">
          <div className="label">
            规则类型<span className="fp">ruleType</span>
          </div>
          <select
            className="sel"
            value={data.ruleType}
            onChange={(e) => patch({ ruleType: e.target.value as WorldRuleData["ruleType"] })}
            aria-label="规则类型"
          >
            {RULE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <div className="label">
            作用域<span className="fp">scope</span>
          </div>
          <select
            className="sel"
            value={data.scope}
            onChange={(e) => patch({ scope: e.target.value as WorldRuleData["scope"] })}
            aria-label="作用域"
          >
            {SCOPES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="constraint">
        <div className="ch">硬约束 · constraints[]</div>
        {data.constraints.map((c, i) => (
          <div key={`constraint-${i}`} className="cline">
            <button
              type="button"
              className="constraint-remove"
              aria-label={`移除 约束 ${i + 1}`}
              onClick={() => removeConstraint(i)}
            >
              <IconX size={12} />
            </button>
            <input
              type="text"
              value={c}
              aria-label={`约束 ${i + 1}`}
              onChange={(e) => updateConstraint(i, e.target.value)}
            />
          </div>
        ))}
        <button
          type="button"
          className="addline"
          onClick={addConstraint}
          aria-label="加约束"
        >
          <IconPlus size={11} />
          约束
        </button>
      </div>

      <ChipList
        label="禁用能力"
        fieldPath="forbiddenAbilities[]"
        tone="danger"
        values={data.forbiddenAbilities ?? []}
        onChange={(next) => patch({ forbiddenAbilities: next })}
      />

      <div className="field">
        <div className="label">
          原文兜底<span className="fp">data.raw</span>
          <span className="muted">· 迁移留底</span>
        </div>
        <textarea
          className="inp"
          style={{ minHeight: "40px" }}
          value={data.raw ?? ""}
          aria-label="原文兜底"
          placeholder="迁移留底"
          onChange={(e) => patch({ raw: e.target.value })}
        />
      </div>
    </div>
  );
}
