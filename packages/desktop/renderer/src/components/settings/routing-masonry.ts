import { useEffect, useState } from "react";
import type { RefObject } from "react";
import { CHAPTER_TAG_LABELS } from "@muses/writing-contracts";
import type { AgentName, ModelRoute } from "@muses/writing-contracts";
import { reasoningLabel } from "../../utils/model-selection";

export interface AgentCard {
  agent: AgentName;
  muse: string;
  role: string;
  desc: string;
  tone: string;
  models: ModelRoute[];
  isPlaceholder: boolean;
}

// No placeholder agents anymore: planner + consolidator are real LLM agents
// (promoted out of "待设计部确认"); composer was removed from ROUTABLE_AGENTS
// entirely (deterministic, no LLM). The mechanism is kept for future use.
const PLACEHOLDER_AGENTS = new Set<AgentName>();
export function isPlaceholderAgent(agent: AgentName): boolean {
  return PLACEHOLDER_AGENTS.has(agent);
}

export function useColumnCount(ref: RefObject<HTMLElement>, colMin = 238, gap = 14): number {
  const [cols, setCols] = useState(2);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const w = el.clientWidth;
        const next = Math.max(1, Math.floor((w + gap) / (colMin + gap)));
        setCols((prev) => (prev === next ? prev : next));
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [ref, colMin, gap]);
  return cols;
}

export function estCardHeight(card: AgentCard): number {
  const base = 92, perRow = 64, emptyNote = 26;
  return base + (card.models.length ? card.models.length * perRow : emptyNote);
}

export function distributeColumns(cards: AgentCard[], cols: number): AgentCard[][] {
  const n = Math.max(1, cols);
  const buckets = Array.from({ length: n }, () => ({ items: [] as AgentCard[], h: 0 }));
  for (const c of cards) {
    let min = 0;
    for (let i = 1; i < n; i++) if (buckets[i]!.h < buckets[min]!.h) min = i;
    buckets[min]!.items.push(c);
    buckets[min]!.h += estCardHeight(c);
  }
  return buckets.map((b) => b.items);
}

export function sortModels(models: ModelRoute[]): ModelRoute[] {
  return [...models].sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0));
}

export interface MetaSeg { text: string; primary: boolean; }
export function modelMeta(m: ModelRoute): MetaSeg[] {
  const segs: MetaSeg[] = [];
  if (m.primary) {
    segs.push({ text: "主要", primary: true });
  } else if (m.tags && m.tags.length) {
    const labels = m.tags.map((t) => CHAPTER_TAG_LABELS[t]);
    const text = labels.length <= 2 ? labels.join("、") : `${labels.slice(0, 2).join("、")} +${labels.length - 2}`;
    segs.push({ text, primary: false });
  }
  segs.push({ text: `温度 ${(m.temperature ?? 1).toFixed(1)}`, primary: false });
  if (m.reasoningEffort && m.reasoningEffort !== "default") {
    segs.push({
      text: `推理 ${reasoningLabel(m.reasoningEffort as Parameters<typeof reasoningLabel>[0])}`,
      primary: false,
    });
  }
  if (m.contextWindow) {
    const cw = m.contextWindow;
    segs.push({ text: cw >= 1000 ? `${Math.round(cw / 1000)}K` : `${cw}`, primary: false });
  }
  return segs;
}
