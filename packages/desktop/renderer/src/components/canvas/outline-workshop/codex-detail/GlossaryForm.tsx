import { useCallback, useState } from "react";
import type { GlossaryCodexEntry } from "@muses/writing-contracts";
import { IconX, IconPlus } from "../../../icons.js";

export interface GlossaryFormProps {
  readonly data: GlossaryCodexEntry["data"];
  readonly onChange: (data: GlossaryCodexEntry["data"]) => void;
}

export function GlossaryForm({ data, onChange }: GlossaryFormProps) {
  const rows = Object.entries(data.fields);
  const setValue = useCallback(
    (key: string, value: string) => {
      onChange({ fields: { ...data.fields, [key]: value } });
    },
    [data.fields, onChange],
  );

  const removeKey = useCallback(
    (key: string) => {
      const next = { ...data.fields };
      delete next[key];
      onChange({ fields: next });
    },
    [data.fields, onChange],
  );

  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");

  const addRow = useCallback(() => {
    const key = newKey.trim();
    if (!key) return;
    onChange({ fields: { ...data.fields, [key]: newValue } });
    setNewKey("");
    setNewValue("");
  }, [data.fields, newKey, newValue, onChange]);

  return (
    <div className="glossary-form">
      <div className="field" style={{ marginTop: 0 }}>
        <label className="label">
          键值表 <span className="fp">data.fields: Record&lt;string, string&gt;</span>
        </label>
        <div className="gloss">
          {rows.map(([k, v]) => (
            <div className="grow" key={k}>
              <span className="gk">{k}</span>
              <input
                className="gv"
                aria-label={`${k} 值`}
                value={v}
                onChange={(e) => setValue(k, e.target.value)}
              />
              <button
                type="button"
                className="iconbtn"
                aria-label={`移除 ${k}`}
                onClick={() => removeKey(k)}
                title="移除"
              >
                <IconX size={14} />
              </button>
            </div>
          ))}
          <div className="grow">
            <input
              className="gk new"
              aria-label="新键"
              placeholder="+ 新键"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addRow();
              }}
            />
            <input
              className="gv new"
              aria-label="值"
              placeholder="值"
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addRow();
              }}
            />
            <button
              type="button"
              className="iconbtn"
              aria-label="添加键值"
              onClick={addRow}
              title="添加"
            >
              <IconPlus size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
