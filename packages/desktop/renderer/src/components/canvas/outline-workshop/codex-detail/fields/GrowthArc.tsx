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

type GrowthMilestone = NonNullable<CharacterGrowthArc["milestones"]>[number];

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

/** Above this dot count the horizontal track degrades to a thumbnail. */
const DENSE_COUNT = 8;
/** Adjacent dots closer than this fraction of the range overlap → dense mode. */
const MIN_GAP_RATIO = 0.04;

function formatChapter(ch: number): string {
  return `CH.${ch}`;
}

function isInsideDisabledFieldset(el: HTMLElement): boolean {
  return el.closest("fieldset")?.disabled === true;
}

/**
 * Read side: prefer contract milestones; legacy data (bare milestoneChapters)
 * is upgraded in memory only — the disk shape stays untouched until an edit.
 */
function toView(arc: CharacterGrowthArc): GrowthMilestone[] {
  const src =
    arc.milestones ??
    arc.milestoneChapters.map((ch) => ({ chapter: ch, promise: "" }));
  return src.map((m) => ({ ...m }));
}

function statusLabel(status: GrowthMilestone["status"]): string | null {
  if (status === "hit") return "兑现";
  if (status === "slipped") return "滑期";
  return null;
}

function dotTitle(m: GrowthMilestone): string {
  const parts = [formatChapter(m.chapter)];
  if (m.status === "hit") parts.push("已兑现");
  else if (m.status === "slipped") parts.push("已滑期");
  parts.push(m.promise.trim().length > 0 ? m.promise : "未设契约");
  return parts.join(" · ");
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

  const list = useMemo(() => toView(arc), [arc]);

  const sorted = useMemo(
    () =>
      list
        .map((m, originalIndex) => ({ m, originalIndex }))
        .sort((a, b) => a.m.chapter - b.m.chapter),
    [list],
  );

  /**
   * Write side: milestone-list edits always double-write — `milestones` in the
   * new contract shape, `milestoneChapters` kept as the synced bare chapter
   * list for backward compatibility.
   */
  const commitList = useCallback(
    (next: GrowthMilestone[]) => {
      patch({
        milestones: next.map((m) => ({ ...m })),
        milestoneChapters: next.map((m) => m.chapter),
      });
    },
    [patch],
  );

  const planned =
    plannedChapters !== undefined && plannedChapters > 0
      ? Math.floor(plannedChapters)
      : null;

  const baseMax = useMemo(() => {
    const maxMilestone = sorted.length > 0 ? sorted[sorted.length - 1]!.m.chapter : 1;
    if (planned !== null) return Math.max(2, planned, maxMilestone);
    return Math.max(2, maxMilestone + RANGE_HEADROOM);
  }, [sorted, planned]);

  /** Dense books (200+ chapters / crowded dots) can't host per-dot controls. */
  const dense = useMemo(() => {
    if (sorted.length > DENSE_COUNT) return true;
    const range = Math.max(1, baseMax - 1);
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i]!.m.chapter - sorted[i - 1]!.m.chapter;
      if (gap / range < MIN_GAP_RATIO) return true;
    }
    return false;
  }, [sorted, baseMax]);

  const percentFor = useCallback(
    (ch: number): number => {
      const range = dragRangeRef.current ?? baseMax;
      return ((ch - 1) / (range - 1)) * 100;
    },
    [baseMax],
  );

  const addMilestone = useCallback(() => {
    const nextChapter = sorted.length
      ? (sorted[sorted.length - 1]?.m.chapter ?? 0) + 1
      : 1;
    commitList([...list, { chapter: nextChapter, promise: "" }]);
  }, [sorted, list, commitList]);

  const removeMilestone = useCallback(
    (originalIndex: number) => {
      commitList(list.filter((_, i) => i !== originalIndex));
    },
    [list, commitList],
  );

  const updateMilestone = useCallback(
    (originalIndex: number, nextChapter: number) => {
      if (!Number.isFinite(nextChapter) || nextChapter < 1) return;
      if (list[originalIndex]?.chapter === nextChapter) return;
      commitList(
        list.map((m, i) => (i === originalIndex ? { ...m, chapter: nextChapter } : m)),
      );
    },
    [list, commitList],
  );

  const updatePromise = useCallback(
    (originalIndex: number, promise: string) => {
      commitList(
        list.map((m, i) => (i === originalIndex ? { ...m, promise } : m)),
      );
    },
    [list, commitList],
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
          <textarea
            className="inp"
            value={arc.initialFlaw}
            placeholder="初始缺陷"
            onChange={(e) => patch({ initialFlaw: e.target.value })}
            aria-label="初始缺陷"
          />
        </div>
        <div className="field">
          <label className="label">当前阶段</label>
          <textarea
            className="inp"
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
          <>
            <div className="arctrack-wrap">
              <div
                className={`arctrack${dense ? " arctrack-thumb" : ""}`}
                ref={trackRef}
                role="list"
                aria-label="里程碑章节"
              >
                <div className="arctrack-line" aria-hidden="true" />
                {sorted.map(({ m, originalIndex }) => (
                  <div
                    key={originalIndex}
                    className="arcmile"
                    role="listitem"
                    style={{ left: `${percentFor(m.chapter)}%` }}
                  >
                    <div
                      className={`arcdot done arcdot-slider${
                        m.status === "hit"
                          ? " st-hit"
                          : m.status === "slipped"
                            ? " st-slipped"
                            : ""
                      }`}
                      role="slider"
                      tabIndex={0}
                      aria-label={`拖动调整 ${formatChapter(m.chapter)}`}
                      aria-valuemin={1}
                      aria-valuemax={baseMax}
                      aria-valuenow={m.chapter}
                      title={dotTitle(m)}
                      onPointerDown={beginDrag(originalIndex)}
                      onKeyDown={onSliderKeyDown(originalIndex, m.chapter)}
                    />
                    <span className="arcmile-tick" aria-hidden="true" />
                    {/* 缩略模式下逐点控件放不下——章节编辑落到下方契约列表 */}
                    {!dense && (
                      <>
                        <div className="ch-row">
                          <span className="ch-prefix" aria-hidden="true">CH.</span>
                          <input
                            className="ch chapter-input"
                            type="number"
                            min={1}
                            value={m.chapter}
                            aria-label={`里程碑章节 ${formatChapter(m.chapter)}`}
                            onChange={(e) =>
                              updateMilestone(originalIndex, Number(e.target.value))
                            }
                          />
                        </div>
                        <button
                          type="button"
                          className="remove-milestone"
                          aria-label={`移除 ${formatChapter(m.chapter)}`}
                          onClick={() => removeMilestone(originalIndex)}
                          title="移除"
                        >
                          <IconX size={10} />
                        </button>
                      </>
                    )}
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

            {/* 契约列表：一章一行（章号 + 兑现徽章 + promise）。密级模式下
             * 章号变输入框并接管移除——时间轴只留缩略。 */}
            <div className="arcrows" role="list" aria-label="里程碑契约">
              {sorted.map(({ m, originalIndex }) => {
                const badge = statusLabel(m.status);
                return (
                  <div key={originalIndex} className="arcrow" role="listitem">
                    {dense ? (
                      <div className="ch-row">
                        <span className="ch-prefix" aria-hidden="true">CH.</span>
                        <input
                          className="ch chapter-input"
                          type="number"
                          min={1}
                          value={m.chapter}
                          aria-label={`列表章节 ${formatChapter(m.chapter)}`}
                          onChange={(e) =>
                            updateMilestone(originalIndex, Number(e.target.value))
                          }
                        />
                      </div>
                    ) : (
                      <span className="ch-tag">{formatChapter(m.chapter)}</span>
                    )}
                    {badge !== null && (
                      <span
                        className={`arc-badge ${m.status ?? ""}`}
                        title={m.status === "hit" ? "已兑现" : "已滑期"}
                      >
                        {badge}
                      </span>
                    )}
                    <input
                      className="promise-input"
                      type="text"
                      value={m.promise}
                      placeholder="这一章要兑现什么…"
                      aria-label={`契约 ${formatChapter(m.chapter)}`}
                      onChange={(e) => updatePromise(originalIndex, e.target.value)}
                    />
                    {dense && (
                      <button
                        type="button"
                        className="remove-milestone"
                        aria-label={`移除里程碑 ${formatChapter(m.chapter)}`}
                        onClick={() => removeMilestone(originalIndex)}
                        title="移除"
                      >
                        <IconX size={10} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
