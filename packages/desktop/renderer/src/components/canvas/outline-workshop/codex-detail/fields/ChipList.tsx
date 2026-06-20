import { useState, useCallback, type KeyboardEvent } from "react";
import { IconPlus, IconX } from "../../../../icons.js";

interface ChipListProps {
  readonly label: string;
  readonly values: string[];
  readonly tone?: "default" | "danger" | "warn";
  readonly fieldPath?: string;
  readonly onChange: (next: string[]) => void;
}

export function ChipList({ label, values, tone = "default", fieldPath, onChange }: ChipListProps) {
  const [input, setInput] = useState("");

  const addChip = useCallback(() => {
    const trimmed = input.trim();
    if (trimmed.length === 0) return;
    if (values.includes(trimmed)) {
      setInput("");
      return;
    }
    onChange([...values, trimmed]);
    setInput("");
  }, [input, values, onChange]);

  const removeChip = useCallback(
    (index: number) => {
      onChange(values.filter((_, i) => i !== index));
    },
    [values, onChange],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addChip();
      }
    },
    [addChip],
  );

  return (
    <div className="field">
      <div className="label">
        {label}
        {fieldPath && <span className="fp">{fieldPath}</span>}
      </div>
      <div className="chiprow">
        {values.map((v, i) => (
          <span key={`${v}-${i}`} className={`chip${tone !== "default" ? ` ${tone}` : ""}`}>
            {v}
            <button
              type="button"
              className="x"
              aria-label={`移除 ${v}`}
              onClick={() => removeChip(i)}
            >
              <IconX size={10} />
            </button>
          </span>
        ))}
        <span className="chip add">
          <IconPlus size={11} />
          <input
            type="text"
            className="chip-input"
            aria-label={label}
            value={input}
            placeholder={label}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </span>
      </div>
    </div>
  );
}
