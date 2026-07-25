import { useCallback, useMemo, useRef } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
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

/** Slider range headroom past the current max milestone — the right edge of
 * the track always leaves room to drag a dot further out. */
const RANGE_HEADROOM = 10;

function formatChapter(ch: number): string {
  return `CH.${ch}`;
}

function isInsideDisabledFieldset(el: HTMLElement): boolean {
  return el.closest("fieldset")?.disabled === true;
}

export function GrowthArc({ value, onChange }: GrowthArcProps) {
  const arc = value ?? emptyArc;
  const trackRef = useRef<HTMLDivElement | null>(null);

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

  const maxChapter = useMemo(() => {
    const max = sorted.length > 0 ? sorted[sorted.length - 1]!.ch : 1;
    return Math.max(2, max + RANGE_HEADROOM);
  }, [sorted]);

  const percentFor = useCallback(
    (ch: number): number => ((ch - 1) / (maxChapter - 1)) * 100,
    [maxChapter],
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
      if (arc.milestoneChapters[originalIndex] === nextChapter) return;
      const next = [...arc.milestoneChapters];
      next[originalIndex] = nextChapter;
      patch({ milestoneChapters: next });
    },
    [arc.milestoneChapters, patch],
  );

  const chapterFromClientX = useCallback(
    (clientX: number): number | null => {
      const track = trackRef.current;
      if (!track) return null;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      return Math.max(1, Math.round(1 + ratio * (maxChapter - 1)));
    },
    [maxChapter],
  );

  const beginDrag = useCallback(
    (originalIndex: number) => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      const target = event.currentTarget;
      if (isInsideDisabledFieldset(target)) return;
      event.preventDefault();
      const onMove = (ev: PointerEvent) => {
        const ch = chapterFromClientX(ev.clientX);
        if (ch !== null) updateMilestone(originalIndex, ch);
      };
      const stop = () => {
        target.removeEventListener("pointermove", onMove);
        target.removeEventListener("pointerup", stop);
        target.removeEventListener("pointercancel", stop);
      };
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // jsdom has no pointer capture — drag still works via listeners.
      }
      target.addEventListener("pointermove", onMove);
      target.addEventListener("pointerup", stop);
      target.addEventListener("pointercancel", stop);
    },
    [chapterFromClientX, updateMilestone],
  );

  const onSliderKeyDown = useCallback(
    (originalIndex: number, ch: number) =>
      (event: ReactKeyboardEvent<HTMLElement>) => {
        if (isInsideDisabledFieldset(event.currentTarget)) return;
        let next: number | null = null;
        if (event.key === "ArrowRight" || event.key === "ArrowUp") {
          next = ch + 1;
        } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
          next = Math.max(1, ch - 1);
        } else if (event.key === "Home") {
          next = 1;
        } else if (event.key === "End") {
          next = maxChapter;
        }
        if (next === null) return;
        event.preventDefault();
        updateMilestone(originalIndex, next);
      },
    [maxChapter, updateMilestone],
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
        <div className="arctrack-wrap">
          <div className="arctrack" ref={trackRef} role="list" aria-label="里程碑章节">
            <div className="arctrack-line" aria-hidden="true" />
            {sorted.map(({ ch, originalIndex }) => (
              <div
                key={originalIndex}
                className="arcmile"
                role="listitem"
                style={{ left: `${percentFor(ch)}%` }}
              >
                <div
                  className="arcdot done arcdot-slider"
                  role="slider"
                  tabIndex={0}
                  aria-label={`拖动调整 ${formatChapter(ch)}`}
                  aria-valuemin={1}
                  aria-valuemax={maxChapter}
                  aria-valuenow={ch}
                  onPointerDown={beginDrag(originalIndex)}
                  onKeyDown={onSliderKeyDown(originalIndex, ch)}
                />
                <span className="arcmile-tick" aria-hidden="true" />
                <div className="ch-row">
                  <span className="ch-prefix" aria-hidden="true">CH.</span>
                  <input
                    className="ch chapter-input"
                    type="number"
                    min={1}
                    value={ch}
                    aria-label={`里程碑章节 ${formatChapter(ch)}`}
                    onChange={(e) =>
                      updateMilestone(originalIndex, Number(e.target.value))
                    }
                  />
                </div>
                <button
                  type="button"
                  className="remove-milestone"
                  aria-label={`移除 ${formatChapter(ch)}`}
                  onClick={() => removeMilestone(originalIndex)}
                  title="移除"
                >
                  <IconX size={10} />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="arctrack-add"
            aria-label="加里程碑"
            title="加里程碑"
            onClick={addMilestone}
          >
            <span className="arcdot add-dot" aria-hidden="true">
              <IconPlus size={10} />
            </span>
            <span className="add-label">加里程碑</span>
          </button>
        </div>
      </div>
    </div>
  );
}
