import { useCallback, useRef, type MouseEvent } from "react";
import type { CharacterCodexEntry } from "@muses/writing-contracts";
import { ChipList } from "./ChipList.js";

type CharacterVoice = NonNullable<CharacterCodexEntry["data"]["voice"]>;

interface VoiceFingerprintProps {
  readonly value: CharacterVoice | undefined;
  readonly onChange: (next: CharacterVoice) => void;
}

const SENTENCE_LENGTHS = ["short", "medium", "long", "mixed"] as const;
const FORMALITY_MIN = 1;
const FORMALITY_MAX = 5;

export function VoiceFingerprint({ value, onChange }: VoiceFingerprintProps) {
  const voice = value ?? {};
  const sliderRef = useRef<HTMLDivElement>(null);

  const patch = useCallback(
    (next: Partial<CharacterVoice>) => {
      onChange({ ...voice, ...next });
    },
    [voice, onChange],
  );

  const handleSliderClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      const el = sliderRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const level = Math.round(FORMALITY_MIN + ratio * (FORMALITY_MAX - FORMALITY_MIN));
      patch({ formalityLevel: level as 1 | 2 | 3 | 4 | 5 });
    },
    [patch],
  );

  const formalityPct = voice.formalityLevel
    ? ((voice.formalityLevel - FORMALITY_MIN) / (FORMALITY_MAX - FORMALITY_MIN)) * 100
    : 0;

  return (
    <div className="voice-fingerprint">
      <ChipList
        label="禁用词"
        fieldPath="voice.forbiddenWords[]"
        tone="danger"
        values={voice.forbiddenWords ?? []}
        onChange={(next) => patch({ forbiddenWords: next })}
      />
      <div className="row-2">
        <ChipList
          label="口头禅"
          fieldPath="catchphrases[]"
          values={voice.catchphrases ?? []}
          onChange={(next) => patch({ catchphrases: next })}
        />
        <ChipList
          label="方言提示"
          fieldPath="dialectHints[]"
          values={voice.dialectHints ?? []}
          onChange={(next) => patch({ dialectHints: next })}
        />
      </div>
      <div className="row-2">
        <div className="field">
          <div className="label">
            句长<span className="fp">sentenceLength</span>
          </div>
          <div className="seg" role="radiogroup" aria-label="句长">
            {SENTENCE_LENGTHS.map((sl) => (
              <span
                key={sl}
                className={voice.sentenceLength === sl ? "on" : ""}
                role="radio"
                aria-checked={voice.sentenceLength === sl}
                onClick={() => patch({ sentenceLength: sl })}
              >
                {sl}
              </span>
            ))}
          </div>
        </div>
        <div className="field">
          <div className="label">
            正式度<span className="fp">formalityLevel · 1–5</span>
          </div>
          <div className="slider" ref={sliderRef} onClick={handleSliderClick}>
            <div className="fill" style={{ width: `${formalityPct}%` }} />
            <div className="knob" style={{ left: `${formalityPct}%` }} />
          </div>
          <div className="scale">
            <span>1 市井</span>
            <span>3</span>
            <span>5 文言</span>
          </div>
        </div>
      </div>
    </div>
  );
}
