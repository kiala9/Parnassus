import { useMemo, useRef, useState } from "react";
import { ROUTABLE_AGENTS, AGENT_META } from "@muses/writing-contracts";
import type { AgentName, ModelRoute, RouterConfig } from "@muses/writing-contracts";
import { useRoutingConfig } from "../../hooks/use-routing-config";
import { useProviders } from "../../hooks/use-providers";
import { flattenEnabledModels, modelKey } from "../../utils/model-selection";
import { modelClassOf } from "../../utils/model-classes";
import { MuseCard } from "./MuseCard";
import { EditModelModal } from "./EditModelModal";
import {
  useColumnCount,
  distributeColumns,
  isPlaceholderAgent,
  type AgentCard,
} from "./routing-masonry";

interface Editing {
  agent: AgentName;
  model: ModelRoute;
  isNew: boolean;
}

const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `m-${Math.random().toString(36).slice(2, 10)}`;

export function SettingsRoutingPage() {
  const { config, save } = useRoutingConfig();
  const { profiles } = useProviders();
  const modelOptions = useMemo(() => flattenEnabledModels(profiles), [profiles]);
  const [editing, setEditing] = useState<Editing | null>(null);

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
        muse: meta.muse || agent,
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
  const editingCard = editing ? cards.find((c) => c.agent === editing.agent) : null;

  const openAdd = (agent: AgentName) => {
    if (!config) return;
    const has = (config.agents?.[agent]?.models?.length ?? 0) > 0;
    const first = modelOptions[0];
    setEditing({
      agent,
      isNew: true,
      model: {
        id: newId(),
        provider: first?.provider.id ?? config.defaults.provider,
        model: first?.model.slug ?? config.defaults.model,
        primary: !has,
        tags: [],
        temperature: config.defaults.temperature,
      },
    });
  };

  const openEdit = (agent: AgentName, id: string) => {
    const m = config?.agents?.[agent]?.models.find((x) => x.id === id);
    if (m) setEditing({ agent, model: m, isNew: false });
  };

  const close = () => setEditing(null);

  // Build the next config, enforce single-primary, apply safe prose-class
  // mixing, and persist immediately.
  const commit = (agent: AgentName, mutate: (models: ModelRoute[]) => ModelRoute[]) => {
    if (!config) return;
    const cur = config.agents?.[agent]?.models ?? [];
    const models = mutate(cur);
    const next: RouterConfig = {
      ...config,
      agents: { ...config.agents, [agent]: { models } },
    };
    const primaryOf = (a: AgentName) =>
      next.agents?.[a]?.models.find((m) => m.primary);
    const wClass = modelClassOf(primaryOf("writer")?.model ?? next.defaults.model);
    const rClass = modelClassOf(primaryOf("reviser")?.model ?? next.defaults.model);
    const allowStyleClassMixing =
      wClass && rClass && wClass !== rClass ? true : next.allowStyleClassMixing;
    void save({ ...next, allowStyleClassMixing });
    setEditing(null);
  };

  const handleSave = (draft: ModelRoute) => {
    if (!editing) return;
    commit(editing.agent, (models) => {
      let out = editing.isNew
        ? [...models, draft]
        : models.map((m) => (m.id === draft.id ? draft : m));
      if (draft.primary) {
        out = out.map((m) => (m.id === draft.id ? m : { ...m, primary: false }));
      }
      return out;
    });
  };

  const handleDelete = (id: string) => {
    if (!editing) return;
    commit(editing.agent, (models) => models.filter((m) => m.id !== id));
  };

  return (
    <div className="settings-page rt-page-v2">
      {/* Always render the ref'd .rt-kanban-wrap (even while config loads via IPC)
          so useColumnCount measures it on mount. Early-returning a different tree
          while config is null left the ref unattached, so cols stuck at its initial
          value and the masonry never reflowed to the real width. */}
      <div className="rt-kanban-wrap" ref={wrapRef}>
        <div className="rt-masonry">
          {config ? (
            columns.map((col, ci) => (
              <div className="rt-masonry-col" key={ci}>
                {col.map((c) => (
                  <MuseCard
                    key={c.agent}
                    card={c}
                    resolveDisplayName={resolveDisplayName}
                    onAddModel={openAdd}
                    onEditModel={openEdit}
                  />
                ))}
              </div>
            ))
          ) : (
            <div className="rt-card-empty">Loading…</div>
          )}
        </div>
      </div>
      {editing && editingCard && (
        <EditModelModal
          key={`${editing.agent}:${editing.model.id}`}
          meta={{ agent: editing.agent, muse: editingCard.muse, role: editingCard.role }}
          model={editing.model}
          isNew={editing.isNew}
          modelOptions={modelOptions}
          onClose={close}
          onSave={handleSave}
          onDelete={handleDelete}
        />
      )}
    </div>
  );
}
