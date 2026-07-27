import { useCallback, useMemo, useRef, useState } from "react";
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

/**
 * One dot on the track = one entry of `milestoneChapters`. A dot is "bare"
 * (mIdx null) until its promise is written — contracts live only in
 * `milestones`, which holds dots with a non-blank promise exclusively.
 */
interface DotView {
  chIdx: number;
  chapter: number;
  mIdx: number | null;
  promise: string;
  stage?: string | undefined;
  status?: GrowthMilestone["status"];
}

/** Local, not-yet-persisted milestone: born as a dot, confirmed by a promise. */
interface DraftMilestone {
  chapter: number;
  text: string;
}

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
 * Read side: match contract milestones onto chapter dots by chapter value
 * (first unclaimed match wins). Legacy data has no `milestones` key at all —
 * every dot is bare, and the disk shape stays untouched until an edit.
 */
function toView(arc: CharacterGrowthArc): DotView[] {
  const ms = arc.milestones ?? [];
  const claimed = new Set<number>();
  return arc.milestoneChapters.map((chapter, chIdx) => {
    const mIdx = ms.findIndex((m, i) => !claimed.has(i) && m.chapter === chapter);
    if (mIdx < 0) return { chIdx, chapter, mIdx: null, promise: "" };
    claimed.add(mIdx);
    const m = ms[mIdx]!;
    return {
      chIdx,
      chapter,
      mIdx,
      promise: m.promise,
      stage: m.stage,
      status: m.status,
    };
  });
}

function statusLabel(status: GrowthMilestone["status"]): string | null {
  if (status === "hit") return "兑现";
  if (status === "slipped") return "滑期";
  return null;
}

function dotTitle(dot: DotView): string {
  const parts = [formatChapter(dot.chapter)];
  if (dot.status === "hit") parts.push("已兑现");
  else if (dot.status === "slipped") parts.push("已滑期");
  parts.push(dot.promise.trim().length > 0 ? dot.promise : "未设契约");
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
  const [draft, setDraft] = useState<DraftMilestone | null>(null);

  const patch = useCallback(
    (next: Partial<CharacterGrowthArc>) => {
      onChange({ ...arc, ...next });
    },
    [arc, onChange],
  );

  const view = useMemo(() => toView(arc), [arc]);

  const sorted = useMemo(
    () => [...view].sort((a, b) => a.chapter - b.chapter),
    [view],
  );

  /**
   * Write side: `milestoneChapters` always carries every dot (bare ones
   * included); `milestones` only ever receives dots with a non-blank promise.
   * On legacy data the `milestones` key stays absent until the first promise
   * is written.
   */
  const commit = useCallback(
    (chapters: number[], ms: GrowthMilestone[] | undefined) => {
      const next: Partial<CharacterGrowthArc> = { milestoneChapters: chapters };
      if (ms !== undefined && (arc.milestones !== undefined || ms.length > 0)) {
        next.milestones = ms;
      }
      patch(next);
    },
    [arc.milestones, patch],
  );

  const planned =
    plannedChapters !== undefined && plannedChapters > 0
      ? Math.floor(plannedChapters)
      : null;

  const baseMax = useMemo(() => {
    const maxMilestone = Math.max(
      sorted.length > 0 ? sorted[sorted.length - 1]!.chapter : 1,
      draft?.chapter ?? 0,
    );
    if (planned !== null) return Math.max(2, planned, maxMilestone);
    return Math.max(2, maxMilestone + RANGE_HEADROOM);
  }, [sorted, planned, draft]);

  /** Dense books (200+ chapters / crowded dots) can't host per-dot controls. */
  const dense = useMemo(() => {
    if (sorted.length > DENSE_COUNT) return true;
    const range = Math.max(1, baseMax - 1);
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i]!.chapter - sorted[i - 1]!.chapter;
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
    if (draft !== null) return;
    const nextChapter = sorted.length
      ? (sorted[sorted.length - 1]?.chapter ?? 0) + 1
      : 1;
    setDraft({ chapter: nextChapter, text: "" });
  }, [draft, sorted]);

  /** Draft confirmation: first non-blank promise commits chapter + promise. */
  const commitDraft = useCallback(
    (promise: string) => {
      if (draft === null) return;
      commit(
        [...arc.milestoneChapters, draft.chapter],
        [...(arc.milestones ?? []), { chapter: draft.chapter, promise }],
      );
      setDraft(null);
    },
    [draft, arc, commit],
  );

  const discardDraft = useCallback(() => setDraft(null), []);

  const removeMilestone = useCallback(
    (chIdx: number) => {
      const dot = view.find((d) => d.chIdx === chIdx);
      const chapters = arc.milestoneChapters.filter((_, i) => i !== chIdx);
      const ms =
        dot?.mIdx != null
          ? (arc.milestones ?? []).filter((_, i) => i !== dot.mIdx)
          : arc.milestones;
      commit(chapters, ms);
    },
    [arc, view, commit],
  );

  const updateMilestone = useCallback(
    (chIdx: number, nextChapter: number) => {
      if (!Number.isFinite(nextChapter) || nextChapter < 1) return;
      if (arc.milestoneChapters[chIdx] === nextChapter) return;
      const chapters = arc.milestoneChapters.map((c, i) =>
        i === chIdx ? nextChapter : c,
      );
      const dot = view.find((d) => d.chIdx === chIdx);
      const ms =
        dot?.mIdx != null
          ? (arc.milestones ?? []).map((m, i) =>
              i === dot.mIdx ? { ...m, chapter: nextChapter } : m,
            )
          : arc.milestones;
      commit(chapters, ms);
    },
    [arc, view, commit],
  );

  /**
   * Promise edits. Blank input never persists: on a bare dot it is a no-op
   * (still uncontracted), on a contracted dot the overwrite is rejected so
   * the previous promise snaps back. First non-blank input on a bare dot
   * confirms it into `milestones` instantly.
   */
  const setPromise = useCallback(
    (dot: DotView, promise: string) => {
      if (promise.trim().length === 0) return;
      if (dot.mIdx === null) {
        commit(arc.milestoneChapters, [
          ...(arc.milestones ?? []),
          { chapter: dot.chapter, promise },
        ]);
      } else {
        commit(
          arc.milestoneChapters,
          (arc.milestones ?? []).map((m, i) =>
            i === dot.mIdx ? { ...m, promise } : m,
          ),
        );
      }
    },
    [arc, commit],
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
    (chIdx: number) => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      const target = event.currentTarget;
      if (isInsideDisabledFieldset(target)) return;
      event.preventDefault();
      dragRangeRef.current = baseMax;
      const onMove = (ev: PointerEvent) => {
        const ch = chapterFromClientX(ev.clientX);
        if (ch !== null) updateMilestone(chIdx, ch);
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
    (chIdx: number, ch: number) =>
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
        updateMilestone(chIdx, next);
      },
    [baseMax, updateMilestone],
  );

  /** Stable row keys by chapter occurrence — a confirmed draft keeps its
   * key (and therefore input focus) across the draft → persisted boundary. */
  const rowKeys = useMemo(() => {
    const seen = new Map<number, number>();
    return sorted.map((d) => {
      const occ = seen.get(d.chapter) ?? 0;
      seen.set(d.chapter, occ + 1);
      return `ch-${d.chapter}-${occ}`;
    });
  }, [sorted]);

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
        {sorted.length === 0 && draft === null ? (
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
                {sorted.map((dot) => (
                  <div
                    key={`dot-${dot.chIdx}`}
                    className="arcmile"
                    role="listitem"
                    style={{ left: `${percentFor(dot.chapter)}%` }}
                  >
                    <div
                      className={`arcdot done arcdot-slider${
                        dot.status === "hit"
                          ? " st-hit"
                          : dot.status === "slipped"
                            ? " st-slipped"
                            : ""
                      }`}
                      role="slider"
                      tabIndex={0}
                      aria-label={`拖动调整 ${formatChapter(dot.chapter)}`}
                      aria-valuemin={1}
                      aria-valuemax={baseMax}
                      aria-valuenow={dot.chapter}
                      title={dotTitle(dot)}
                      onPointerDown={beginDrag(dot.chIdx)}
                      onKeyDown={onSliderKeyDown(dot.chIdx, dot.chapter)}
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
                            value={dot.chapter}
                            aria-label={`里程碑章节 ${formatChapter(dot.chapter)}`}
                            onChange={(e) =>
                              updateMilestone(dot.chIdx, Number(e.target.value))
                            }
                          />
                        </div>
                        <button
                          type="button"
                          className="remove-milestone"
                          aria-label={`移除 ${formatChapter(dot.chapter)}`}
                          onClick={() => removeMilestone(dot.chIdx)}
                          title="移除"
                        >
                          <IconX size={10} />
                        </button>
                      </>
                    )}
                  </div>
                ))}
                {/* 草稿点：空心虚线，promise 未转正前不落盘 */}
                {draft !== null && (
                  <div
                    className="arcmile arcmile-draft"
                    role="listitem"
                    style={{ left: `${percentFor(draft.chapter)}%` }}
                  >
                    <div
                      className="arcdot arcdot-draft"
                      title={`${formatChapter(draft.chapter)} · 未设契约`}
                      aria-hidden="true"
                    />
                    <span className="arcmile-tick" aria-hidden="true" />
                  </div>
                )}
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

            {/* 契约列表：一章一行（章号 + 徽章 + promise）。裸点挂琥珀
             * 「未设契约」徽章，补写 promise 的瞬间转正；密级模式下章号
             * 变输入框并接管移除——时间轴只留缩略。 */}
            <div className="arcrows" role="list" aria-label="里程碑契约">
              {sorted.map((dot, i) => {
                const badge = dot.mIdx !== null ? statusLabel(dot.status) : null;
                return (
                  <div key={rowKeys[i]} className="arcrow" role="listitem">
                    {dense ? (
                      <div className="ch-row">
                        <span className="ch-prefix" aria-hidden="true">CH.</span>
                        <input
                          className="ch chapter-input"
                          type="number"
                          min={1}
                          value={dot.chapter}
                          aria-label={`列表章节 ${formatChapter(dot.chapter)}`}
                          onChange={(e) =>
                            updateMilestone(dot.chIdx, Number(e.target.value))
                          }
                        />
                      </div>
                    ) : (
                      <span className="ch-tag">{formatChapter(dot.chapter)}</span>
                    )}
                    {dot.mIdx === null && (
                      <span className="arc-badge unset" title="未设契约">
                        未设契约
                      </span>
                    )}
                    {badge !== null && (
                      <span
                        className={`arc-badge ${dot.status ?? ""}`}
                        title={dot.status === "hit" ? "已兑现" : "已滑期"}
                      >
                        {badge}
                      </span>
                    )}
                    <input
                      className="promise-input"
                      type="text"
                      value={dot.promise}
                      placeholder="这一章要兑现什么…"
                      aria-label={`契约 ${formatChapter(dot.chapter)}`}
                      onChange={(e) => setPromise(dot, e.target.value)}
                    />
                    {dense && (
                      <button
                        type="button"
                        className="remove-milestone"
                        aria-label={`移除里程碑 ${formatChapter(dot.chapter)}`}
                        onClick={() => removeMilestone(dot.chIdx)}
                        title="移除"
                      >
                        <IconX size={10} />
                      </button>
                    )}
                  </div>
                );
              })}
              {draft !== null && (
                <div className="arcrow draft" role="listitem">
                  <span className="ch-tag">{formatChapter(draft.chapter)}</span>
                  <span className="arc-badge unset" title="未设契约">
                    未设契约
                  </span>
                  <input
                    className="promise-input"
                    type="text"
                    autoFocus
                    value={draft.text}
                    placeholder="这一章要兑现什么…（写完自动转正）"
                    aria-label={`契约 ${formatChapter(draft.chapter)}`}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v.trim().length === 0) {
                        setDraft({ ...draft, text: v });
                      } else {
                        commitDraft(v);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") discardDraft();
                    }}
                    onBlur={() => {
                      if (draft.text.trim().length === 0) discardDraft();
                    }}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
