import { useCallback, useMemo } from "react";
import type { CharacterCodexEntry } from "@muses/writing-contracts";

import { IconPlus, IconX } from "../../../../icons.js";

type CharacterGrowthArc = NonNullable<
  CharacterCodexEntry["data"]["growthArc"]
>;

interface GrowthArcProps {
  value: CharacterGrowthArc | undefined;
  onChange: (next: CharacterGrowthArc) => void;
}

const emptyArc: CharacterGrowthArc = {
  initialFlaw: "",
  currentStage: "",
  milestoneChapters: [],
};

function formatChapter(ch: number): string {
  return `CH.${ch}`;
}

export function GrowthArc({ value, onChange }: GrowthArcProps) {
  const arc = value ?? emptyArc;

  const patch = useCallback(
    (next: Partial<CharacterGrowthArc>) => {
      onChange({ ...arc, ...next });
    },
    [arc, onChange],
  );

  const sorted = useMemo(
    () =>
      [...arc.milestoneChapters]
        .map((ch, originalIndex) => ({ ch, originalIndex }))
        .sort((a, b) => a.ch - b.ch),
    [arc.milestoneChapters],
  );

  const addMilestone = useCallback(() => {
    const nextChapter = sorted.length
      ? (sorted[sorted.length - 1]?.ch ?? 0) + 1
      : 1;
    patch({ milestoneChapters: [...arc.milestoneChapters, nextChapter] });
  }, [sorted, arc.milestoneChapters, patch]);

  const removeMilestone = useCallback(
    (originalIndex: number) => {
      patch({
        milestoneChapters: arc.milestoneChapters.filter((_, i) => i !== originalIndex),
      });
    },
    [arc.milestoneChapters, patch],
  );

  const updateMilestone = useCallback(
    (originalIndex: number, nextChapter: number) => {
      if (!Number.isFinite(nextChapter) || nextChapter < 1) return;
      const next = [...arc.milestoneChapters];
      next[originalIndex] = nextChapter;
      patch({ milestoneChapters: next });
    },
    [arc.milestoneChapters, patch],
  );

  return (
    <div className="growth-arc">
      <div className="row-2">
        <div className="field">
          <label className="label">初始缺陷</label>
          <input
            className="inp"
            type="text"
            value={arc.initialFlaw}
            placeholder="初始缺陷"
            onChange={(e) => patch({ initialFlaw: e.target.value })}
            aria-label="初始缺陷"
          />
        </div>
        <div className="field">
          <label className="label">当前阶段</label>
          <input
            className="inp"
            type="text"
            value={arc.currentStage}
            placeholder="当前阶段"
            onChange={(e) => patch({ currentStage: e.target.value })}
            aria-label="当前阶段"
          />
        </div>
      </div>

      <div className="field">
        <label className="label">里程碑章节</label>
        <div className="arc" role="list" aria-label="里程碑章节">
          {sorted.map(({ ch, originalIndex }) => (
            <div key={`${ch}-${originalIndex}`} className="arcnode" role="listitem">
              <div className="arcdot done" aria-hidden="true" />
              <label className="ch chapter-label" htmlFor={`milestone-${originalIndex}`}>
                CH.
              </label>
              <input
                id={`milestone-${originalIndex}`}
                className="ch chapter-input"
                type="number"
                min={1}
                value={ch}
                aria-label={`里程碑章节 ${formatChapter(ch)}`}
                onChange={(e) =>
                  updateMilestone(originalIndex, Number(e.target.value))
                }
              />
              <button
                type="button"
                className="lb remove-milestone"
                aria-label={`移除 ${formatChapter(ch)}`}
                onClick={() => removeMilestone(originalIndex)}
                title="移除"
              >
                <IconX size={10} />
              </button>
            </div>
          ))}
          <div className="arcline" aria-hidden="true" />
          <div className="arcnode">
            <button
              type="button"
              className="arcdot add-dot"
              aria-label="加里程碑"
              onClick={addMilestone}
              title="加里程碑"
            >
              <IconPlus size={10} />
            </button>
            <div className="ch addch" aria-hidden="true">
              ＋
            </div>
            <span className="lb muted">加里程碑</span>
          </div>
        </div>
      </div>
    </div>
  );
}
