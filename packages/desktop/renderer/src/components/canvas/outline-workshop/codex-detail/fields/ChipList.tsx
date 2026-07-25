import { useState, useCallback, type KeyboardEvent, type ReactNode } from "react";
import { IconPlus, IconX } from "../../../../icons.js";

interface ChipListProps {
  readonly label: string;
  readonly values: string[];
  readonly tone?: "default" | "positive" | "danger" | "warn";
  readonly onChange: (next: string[]) => void;
  /** Optional display renderer for chip content (stored text stays untouched). */
  readonly renderValue?: (value: string) => ReactNode;
}

export function ChipList({ label, values, tone = "default", onChange, renderValue }: ChipListProps) {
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
      </div>
      <div className="chiprow">
        {values.map((v, i) => (
          <span key={`${v}-${i}`} className={`chip${tone !== "default" ? ` ${tone}` : ""}`}>
            {renderValue ? renderValue(v) : v}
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
