import { useMemo, useRef } from "react";
import { ROUTABLE_AGENTS, AGENT_META } from "@muses/writing-contracts";
import type { AgentName, ModelRoute } from "@muses/writing-contracts";
import { useRoutingConfig } from "../../hooks/use-routing-config";
import { useProviders } from "../../hooks/use-providers";
import { flattenEnabledModels, modelKey } from "../../utils/model-selection";
import { MuseCard } from "./MuseCard";
import {
  useColumnCount,
  distributeColumns,
  isPlaceholderAgent,
  type AgentCard,
} from "./routing-masonry";

export function SettingsRoutingPage() {
  const { config } = useRoutingConfig();
  const { profiles } = useProviders();
  const modelOptions = useMemo(() => flattenEnabledModels(profiles), [profiles]);

  const nameByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of modelOptions) map.set(opt.key, opt.model.name);
    return map;
  }, [modelOptions]);
  const resolveDisplayName = (m: ModelRoute) =>
    nameByKey.get(modelKey(m.provider, m.model)) ?? m.model;

  const cards: AgentCard[] = useMemo(() => {
    if (!config) return [];
    return ROUTABLE_AGENTS.map((agent) => {
      const meta = AGENT_META[agent];
      return {
        agent,
        muse: meta.muse,
        role: meta.role,
        desc: meta.desc,
        tone: meta.tone,
        models: config.agents?.[agent]?.models ?? [],
        isPlaceholder: isPlaceholderAgent(agent),
      };
    });
  }, [config]);

  const wrapRef = useRef<HTMLDivElement>(null);
  const cols = useColumnCount(wrapRef);
  const columns = useMemo(() => distributeColumns(cards, cols), [cards, cols]);

  // Handlers are stubbed here; modal + persistence land in the next task.
  const onAddModel = (_agent: AgentName) => {};
  const onEditModel = (_agent: AgentName, _id: string) => {};

  if (!config) {
    return (
      <div className="rt-page-v2">
        <div className="rt-card-empty">Loading…</div>
      </div>
    );
  }

  return (
    <div className="settings-page rt-page-v2">
      <div className="rt-kanban-wrap" ref={wrapRef}>
        <div className="rt-masonry">
          {columns.map((col, ci) => (
            <div className="rt-masonry-col" key={ci}>
              {col.map((c) => (
                <MuseCard
                  key={c.agent}
                  card={c}
                  resolveDisplayName={resolveDisplayName}
                  onAddModel={onAddModel}
                  onEditModel={onEditModel}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
