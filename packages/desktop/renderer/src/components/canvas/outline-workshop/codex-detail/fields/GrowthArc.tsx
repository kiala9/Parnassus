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
  /**
   * Planned total chapters from the book binding (bible). When present the
   * track range is exactly 1..plannedChapters so dot positions map to real
   * book chapters; otherwise falls back to max-milestone + headroom.
   */
  plannedChapters?: number | undefined;
}

const emptyArc: CharacterGrowthArc = {
  initialFlaw: "",
  currentStage: "",
  milestoneChapters: [],
};

/** Fallback range headroom past the current max milestone (no planned total). */
const RANGE_HEADROOM = 10;

function formatChapter(ch: number): string {
  return `CH.${ch}`;
}

function isInsideDisabledFieldset(el: HTMLElement): boolean {
  return el.closest("fieldset")?.disabled === true;
}

export function GrowthArc({ value, onChange, plannedChapters }: GrowthArcProps) {
  const arc = value ?? emptyArc;
  const trackRef = useRef<HTMLDivElement | null>(null);
  /**
   * Range frozen for the duration of a drag gesture. Without the freeze the
   * range recomputes on every emitted move (max milestone grows / headroom
   * shifts), which makes the dragged dot jitter away from the cursor.
   */
  const dragRangeRef = useRef<number | null>(null);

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

  const planned =
    plannedChapters !== undefined && plannedChapters > 0
      ? Math.floor(plannedChapters)
      : null;

  const baseMax = useMemo(() => {
    const maxMilestone = sorted.length > 0 ? sorted[sorted.length - 1]!.ch : 1;
    if (planned !== null) return Math.max(2, planned, maxMilestone);
    return Math.max(2, maxMilestone + RANGE_HEADROOM);
  }, [sorted, planned]);

  const percentFor = useCallback(
    (ch: number): number => {
      const range = dragRangeRef.current ?? baseMax;
      return ((ch - 1) / (range - 1)) * 100;
    },
    [baseMax],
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
      const range = dragRangeRef.current ?? baseMax;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      return Math.max(1, Math.round(1 + ratio * (range - 1)));
    },
    [baseMax],
  );

  const beginDrag = useCallback(
    (originalIndex: number) => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      const target = event.currentTarget;
      if (isInsideDisabledFieldset(target)) return;
      event.preventDefault();
      dragRangeRef.current = baseMax;
      const onMove = (ev: PointerEvent) => {
        const ch = chapterFromClientX(ev.clientX);
        if (ch !== null) updateMilestone(originalIndex, ch);
      };
      const stop = () => {
        dragRangeRef.current = null;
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
    [baseMax, chapterFromClientX, updateMilestone],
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
          next = baseMax;
        }
        if (next === null) return;
        event.preventDefault();
        updateMilestone(originalIndex, next);
      },
    [baseMax, updateMilestone],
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
        <label className="label">
          里程碑章节
          <span className="arctrack-range muted">1 — {baseMax}</span>
        </label>
        {sorted.length === 0 ? (
          <>
            <button
              type="button"
              className="arctrack-empty"
              aria-label="加里程碑"
              title="加里程碑"
              onClick={addMilestone}
            >
              <span className="arcdot add-dot" aria-hidden="true">
                <IconPlus size={10} />
              </span>
              <span className="arctrack-empty-text">添加第一个里程碑</span>
              <span className="arctrack-empty-hint">
                {planned !== null
                  ? `全书计划 ${planned} 章 · 点击设置成长弧关键节点`
                  : "点击设置成长弧的关键章节节点"}
              </span>
            </button>
            {/* 只读态（fieldset[disabled]）下按钮被 CSS 隐藏，改显静态占位 —
             * 禁用的按钮点了没反应，只会迷惑。 */}
            <div
              className="arctrack-empty arctrack-empty-static"
              data-testid="growth-arc-empty-readonly"
            >
              <span className="arctrack-empty-text">暂无里程碑</span>
              <span className="arctrack-empty-hint">编辑态下可添加章节节点</span>
            </div>
          </>
        ) : (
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
                    aria-valuemax={baseMax}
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
        )}
      </div>
    </div>
  );
}
