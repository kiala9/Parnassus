import { useState, useEffect, useMemo } from "react";
import { useRoutingConfig } from "../../hooks/use-routing-config";
import { MAIN_AGENTS } from "./routing-main-agents";
import { AGENT_META } from "@muses/writing-contracts";
import type {
  RouterConfig,
  ModelRoute,
  AgentName,
  ModelClass,
} from "@muses/writing-contracts";
import { useProviders } from "../../hooks/use-providers";
import { flattenEnabledModels, modelKey } from "../../utils/model-selection";
import { modelClassOf } from "../../utils/model-classes";

/**
 * Routing v2 — transitional page (sub-project A).
 *
 * Shows one row per routable agent and lets you pick that agent's PRIMARY
 * model + temperature. The full muse-card / multi-model / beat-tag editor is
 * sub-project B; this transitional page only keeps routing configurable
 * (primary per agent) against the v2 schema so the app stays functional
 * between A and B shipping. Condition routing (chapterRange / intentTag /
 * mode) was dropped in v2.
 */
export function SettingsRoutingPage() {
  const { config, save } = useRoutingConfig();
  const [draft, setDraft] = useState<RouterConfig | null>(null);

  const { profiles } = useProviders();
  const modelOptions = useMemo(() => flattenEnabledModels(profiles), [profiles]);

  useEffect(() => {
    if (config) setDraft(config);
  }, [config]);

  if (!draft) {
    return <div className="srp-loading">Loading routing config...</div>;
  }

  const renderModelOptions = (currentProvider: string, currentModel: string) => {
    const currentKey = modelKey(currentProvider, currentModel);
    const exists = modelOptions.some((opt) => opt.key === currentKey);
    const options = modelOptions.map((opt) => (
      <option key={opt.key} value={opt.key}>
        {opt.model.name} ({opt.provider.label})
      </option>
    ));
    if (!exists && currentProvider && currentModel) {
      options.unshift(
        <option key={currentKey} value={currentKey}>
          {currentProvider}/{currentModel} (unavailable)
        </option>,
      );
    }
    return options;
  };

  const primaryOf = (agent: AgentName): ModelRoute | undefined =>
    draft.agents?.[agent]?.models.find((m) => m.primary);

  // Update (or create) an agent's primary model in-place.
  const patchPrimary = (agent: AgentName, patch: Partial<ModelRoute>) => {
    setDraft((d) => {
      if (!d) return d;
      const cur = d.agents?.[agent]?.models ?? [];
      const idx = cur.findIndex((m) => m.primary);
      let models: ModelRoute[];
      if (idx >= 0) {
        models = cur.map((m, i) => (i === idx ? { ...m, ...patch } : m));
      } else {
        models = [
          ...cur,
          {
            id: `${agent}-primary`,
            provider: d.defaults.provider,
            model: d.defaults.model,
            primary: true,
            tags: [],
            temperature: d.defaults.temperature,
            ...patch,
          },
        ];
      }
      return { ...d, agents: { ...d.agents, [agent]: { models } } };
    });
  };

  const handleModelChange = (agent: AgentName, key: string) => {
    const i = key.indexOf("::");
    if (i === -1) return;
    patchPrimary(agent, { provider: key.slice(0, i), model: key.slice(i + 2) });
  };

  const handleTempChange = (agent: AgentName, temp: number) => {
    patchPrimary(agent, { temperature: temp });
  };

  const writerClass = modelClassOf(primaryOf("writer")?.model ?? draft.defaults.model);
  const reviserClass = modelClassOf(primaryOf("reviser")?.model ?? draft.defaults.model);
  const showNudge = writerClass && reviserClass && writerClass !== reviserClass;

  const handleSave = async () => {
    // Keep the Style Consistency Guard (G) in sync with writer/reviser primary
    // class: same class -> lock; different -> allow mixing.
    let proseModelClass: ModelClass | undefined = draft.proseModelClass;
    let allowStyleClassMixing = draft.allowStyleClassMixing ?? false;
    if (writerClass && reviserClass) {
      if (writerClass === reviserClass) {
        proseModelClass = writerClass;
        allowStyleClassMixing = false;
      } else {
        proseModelClass = undefined;
        allowStyleClassMixing = true;
      }
    }
    await save({ ...draft, proseModelClass, allowStyleClassMixing });
  };

  return (
    <div className="srp-container">
      {showNudge && (
        <div className="srp-nudge">
          <svg
            className="srp-nudge-icon"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ marginRight: "6px", color: "var(--brand)" }}
          >
            <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <span>
            writer 与 reviser 选择了不同的 model class。文风可能漂移；保存即接受此风险（allowStyleClassMixing 将被打开）。
          </span>
        </div>
      )}

      <div className="srp-body-content">
        <div className="srp-simple-table">
          <div className="srp-table-header">
            <div>Agent</div>
            <div>主要模型</div>
            <div>Class</div>
            <div>Temperature</div>
          </div>
          <div className="srp-table-body">
            {MAIN_AGENTS.map((agent) => {
              const primary = primaryOf(agent);
              const currentProvider = primary?.provider ?? draft.defaults.provider;
              const currentModel = primary?.model ?? draft.defaults.model;
              const currentTemp = primary?.temperature ?? draft.defaults.temperature;
              const mClass = modelClassOf(currentModel);
              const meta = AGENT_META[agent as keyof typeof AGENT_META];

              return (
                <div key={agent} className="srp-table-row" data-row="agent">
                  <div className="srp-agent-name">
                    {meta?.role ?? agent}
                    <span style={{ color: "var(--text-4)", marginLeft: 6, fontSize: 11 }}>
                      {agent}
                    </span>
                  </div>
                  <div className="srp-model-select-wrapper">
                    <select
                      className="srp-select"
                      value={modelKey(currentProvider, currentModel)}
                      onChange={(e) => handleModelChange(agent, e.target.value)}
                    >
                      {renderModelOptions(currentProvider, currentModel)}
                    </select>
                  </div>
                  <div className="srp-model-class">
                    <span className={`srp-class-badge is-${mClass}`}>{mClass ?? "—"}</span>
                  </div>
                  <div className="srp-temp-input-wrapper">
                    <input
                      className="srp-input-number"
                      type="number"
                      min="0"
                      max="2"
                      step="0.1"
                      value={currentTemp}
                      onChange={(e) =>
                        handleTempChange(agent, parseFloat(e.target.value) || 0.7)
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="srp-footer-actions">
        <button className="srp-btn-primary" onClick={handleSave}>
          Save
        </button>
      </div>
    </div>
  );
}
