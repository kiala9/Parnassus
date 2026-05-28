import { useState, useEffect, useMemo } from "react";
import { useRoutingConfig } from "../../hooks/use-routing-config";
import { MAIN_AGENTS } from "./routing-main-agents";
import type { RouterConfig, RouteSpec, AgentName, ModelClass, ChapterTag } from "@muses/writing-contracts";
import { useProviders } from "../../hooks/use-providers";
import { flattenEnabledModels, modelKey } from "../../utils/model-selection";
import { modelClassOf } from "../../utils/model-classes";

const ALL_AGENTS: AgentName[] = [
  "architect",
  "planner",
  "composer",
  "writer",
  "extractor",
  "reconciler",
  "auditor",
  "auditor-prose-surface",
  "auditor-memo-compliance",
  "auditor-continuity",
  "auditor-structural",
  "reviser",
  "consolidator",
  "foundation-reviewer",
  "revision-relevance-reviewer",
];

export function SettingsRoutingPage() {
  const { config, save } = useRoutingConfig();
  const [view, setView] = useState<"simple" | "advanced">("simple");
  const [draft, setDraft] = useState<RouterConfig | null>(null);

  const { profiles } = useProviders();
  const modelOptions = useMemo(() => flattenEnabledModels(profiles), [profiles]);

  useEffect(() => {
    if (config) {
      setDraft(config);
    }
  }, [config]);

  if (!draft) {
    return <div className="srp-loading">Loading routing config...</div>;
  }

  const renderModelOptions = (currentProvider?: string, currentModel?: string) => {
    const provider = currentProvider || draft.defaults.provider;
    const model = currentModel || draft.defaults.model;
    const currentKey = modelKey(provider, model);
    const exists = modelOptions.some((opt) => opt.key === currentKey);
    const options = modelOptions.map((opt) => (
      <option key={opt.key} value={opt.key}>
        {opt.model.name} ({opt.provider.label})
      </option>
    ));
    if (!exists && provider && model) {
      options.unshift(
        <option key={currentKey} value={currentKey}>
          {provider}/{model} (unavailable)
        </option>
      );
    }
    return options;
  };

  // Calculate classes for simple view nudge
  const writerRoute = draft.routes.find((r) => r.agent === "writer" && !r.when);
  const reviserRoute = draft.routes.find((r) => r.agent === "reviser" && !r.when);
  const writerClass = writerRoute ? modelClassOf(writerRoute.model) : modelClassOf(draft.defaults.model);
  const reviserClass = reviserRoute ? modelClassOf(reviserRoute.model) : modelClassOf(draft.defaults.model);
  const showNudge = writerClass && reviserClass && writerClass !== reviserClass;

  const hasConditional = draft.routes.some((r) => r.when && Object.keys(r.when).length > 0);

  const handleSimpleModelChange = (agent: AgentName, key: string) => {
    const idx = key.indexOf("::");
    if (idx === -1) return;
    const provider = key.slice(0, idx);
    const model = key.slice(idx + 2);

    const existingIndex = draft.routes.findIndex((r) => r.agent === agent && !r.when);
    let newRoutes = [...draft.routes];

    if (existingIndex >= 0) {
      newRoutes[existingIndex] = {
        ...newRoutes[existingIndex]!,
        model,
        provider,
      };
    } else {
      newRoutes.push({
        agent,
        model,
        provider,
        temperature: draft.defaults.temperature,
      });
    }

    setDraft({ ...draft, routes: newRoutes });
  };

  const handleSimpleTemperatureChange = (agent: AgentName, temp: number) => {
    const existingIndex = draft.routes.findIndex((r) => r.agent === agent && !r.when);
    let newRoutes = [...draft.routes];

    if (existingIndex >= 0) {
      newRoutes[existingIndex] = {
        ...newRoutes[existingIndex]!,
        temperature: temp,
      };
    } else {
      newRoutes.push({
        agent,
        model: draft.defaults.model,
        provider: draft.defaults.provider,
        temperature: temp,
      });
    }

    setDraft({ ...draft, routes: newRoutes });
  };

  const handleSave = async () => {
    if (view === "simple") {
      // 1. Build unconditional routes for MAIN_AGENTS. Preserve others.
      const preserved = draft.routes.filter(
        (r) => (r.when && Object.keys(r.when).length > 0) || !MAIN_AGENTS.includes(r.agent as any)
      );

      const unconditional: RouteSpec[] = MAIN_AGENTS.map((agent) => {
        const existing = draft.routes.find((r) => r.agent === agent && !r.when);
        return {
          agent,
          model: existing?.model ?? draft.defaults.model,
          provider: existing?.provider ?? draft.defaults.provider,
          temperature: existing?.temperature ?? draft.defaults.temperature,
        };
      });

      const nextRoutes = [...preserved, ...unconditional];

      // 2. Compute class-lock fields
      const writerR = unconditional.find((r) => r.agent === "writer");
      const reviserR = unconditional.find((r) => r.agent === "reviser");
      const wCls = writerR ? modelClassOf(writerR.model) : modelClassOf(draft.defaults.model);
      const rCls = reviserR ? modelClassOf(reviserR.model) : modelClassOf(draft.defaults.model);

      let proseModelClass: ModelClass | undefined = draft.proseModelClass;
      let allowStyleClassMixing: boolean = draft.allowStyleClassMixing ?? false;

      if (wCls && rCls) {
        if (wCls === rCls) {
          proseModelClass = wCls;
          allowStyleClassMixing = false;
        } else {
          proseModelClass = undefined;
          allowStyleClassMixing = true;
        }
      }

      await save({
        ...draft,
        routes: nextRoutes,
        proseModelClass,
        allowStyleClassMixing,
      });
    } else {
      // Advanced view: Save verbatim
      await save(draft);
    }
  };

  const handleAddAdvancedRoute = () => {
    const newRoute: RouteSpec = {
      agent: "writer",
      model: draft.defaults.model,
      provider: draft.defaults.provider,
      temperature: draft.defaults.temperature,
    };
    setDraft({
      ...draft,
      routes: [...draft.routes, newRoute],
    });
  };

  const handleRemoveAdvancedRoute = (index: number) => {
    const newRoutes = draft.routes.filter((_, i) => i !== index);
    setDraft({ ...draft, routes: newRoutes });
  };

  const handleAdvancedRouteFieldChange = (index: number, field: keyof RouteSpec, value: any) => {
    const newRoutes = [...draft.routes];
    if (newRoutes[index]) {
      if (field === "model") {
        const key = value as string;
        const idx = key.indexOf("::");
        if (idx !== -1) {
          const provider = key.slice(0, idx);
          const model = key.slice(idx + 2);
          newRoutes[index] = {
            ...newRoutes[index]!,
            provider,
            model,
          };
        }
      } else {
        newRoutes[index] = {
          ...newRoutes[index]!,
          [field]: value,
        };
      }
    }
    setDraft({ ...draft, routes: newRoutes });
  };

  const handleAdvancedRouteWhenChange = (index: number, key: string, value: any) => {
    const newRoutes = [...draft.routes];
    if (newRoutes[index]) {
      const when = { ...(newRoutes[index]!.when || {}) };
      if (value === "" || value === undefined) {
        delete (when as any)[key];
      } else {
        (when as any)[key] = value;
      }
      if (Object.keys(when).length === 0) {
        delete newRoutes[index]!.when;
      } else {
        newRoutes[index]!.when = when;
      }
    }
    setDraft({ ...draft, routes: newRoutes });
  };

  const handleAdvancedRouteChapterRangeChange = (index: number, key: "from" | "to", value: string) => {
    const newRoutes = [...draft.routes];
    if (newRoutes[index]) {
      const when = { ...(newRoutes[index]!.when || {}) };
      const range = { ...(when.chapterRange || {}) };
      
      const numVal = parseInt(value, 10);
      if (isNaN(numVal)) {
        delete (range as any)[key];
      } else {
        (range as any)[key] = numVal;
      }

      if (Object.keys(range).length === 0) {
        delete when.chapterRange;
      } else {
        when.chapterRange = range;
      }

      if (Object.keys(when).length === 0) {
        delete newRoutes[index]!.when;
      } else {
        newRoutes[index]!.when = when;
      }
    }
    setDraft({ ...draft, routes: newRoutes });
  };

  return (
    <div className="srp-container">
      {/* Top View Toggle Tab */}
      <div className="srp-header-tabs">
        <button
          className={`srp-tab-btn ${view === "simple" ? "is-active" : ""}`}
          onClick={() => setView("simple")}
        >
          Simple
        </button>
        <button
          className={`srp-tab-btn ${view === "advanced" ? "is-active" : ""}`}
          onClick={() => setView("advanced")}
        >
          Advanced
        </button>
      </div>

      {/* Warnings & Hints */}
      {view === "simple" && showNudge && (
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
            writer 与 reviser 选择了不同的 model class。文风可能漂移，G v1 Comparator 仍会触发 style.drift event。点击「Save」即接受此风险。
          </span>
        </div>
      )}

      {view === "simple" && hasConditional && (
        <div className="srp-hint">
          这份 routing 包含高级 condition routing，simple view 仅展示 unconditional 部分。完整编辑请到 Advanced view。
        </div>
      )}

      {/* Main Form Body */}
      <div className="srp-body-content">
        {view === "simple" ? (
          <div className="srp-simple-table">
            <div className="srp-table-header">
              <div>Agent</div>
              <div>Model</div>
              <div>Class</div>
              <div>Temperature</div>
            </div>
            <div className="srp-table-body">
              {MAIN_AGENTS.map((agent) => {
                const route = draft.routes.find((r) => r.agent === agent && !r.when);
                const currentProvider = route?.provider || draft.defaults.provider;
                const currentModel = route?.model || draft.defaults.model;
                const currentTemp = route?.temperature ?? draft.defaults.temperature;
                const mClass = modelClassOf(currentModel);

                return (
                  <div key={agent} className="srp-table-row" data-row="agent">
                    <div className="srp-agent-name">{agent}</div>
                    <div className="srp-model-select-wrapper">
                      <select
                        className="srp-select"
                        value={modelKey(currentProvider, currentModel)}
                        onChange={(e) => handleSimpleModelChange(agent, e.target.value)}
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
                        onChange={(e) => handleSimpleTemperatureChange(agent, parseFloat(e.target.value) || 0.7)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="srp-advanced-form">
            <h4 className="srp-section-title">Route Overrides</h4>
            <div className="srp-routes-list">
              {draft.routes.map((route, idx) => {
                const condition = route.when || {};
                const range = condition.chapterRange || {};
                const currentProvider = route.provider || draft.defaults.provider;
                const currentModel = route.model || draft.defaults.model;

                return (
                  <div key={idx} className="srp-route-card">
                    <div className="srp-card-header">
                      <div className="srp-card-title">Route #{idx + 1}</div>
                      <button
                        className="srp-btn-danger"
                        type="button"
                        onClick={() => handleRemoveAdvancedRoute(idx)}
                      >
                        Delete
                      </button>
                    </div>
                    <div className="srp-card-grid">
                      {/* Agent Field */}
                      <div className="srp-form-group">
                        <label className="srp-label">Agent</label>
                        <select
                          className="srp-select"
                          data-field="agent"
                          value={route.agent}
                          onChange={(e) => handleAdvancedRouteFieldChange(idx, "agent", e.target.value as AgentName)}
                        >
                          {ALL_AGENTS.map((a) => (
                            <option key={a} value={a}>
                              {a}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Model Field */}
                      <div className="srp-form-group">
                        <label className="srp-label">Model</label>
                        <select
                          className="srp-select"
                          value={modelKey(currentProvider, currentModel)}
                          onChange={(e) => handleAdvancedRouteFieldChange(idx, "model", e.target.value)}
                        >
                          {renderModelOptions(currentProvider, currentModel)}
                        </select>
                      </div>

                      {/* Temperature Field */}
                      <div className="srp-form-group">
                        <label className="srp-label">Temperature</label>
                        <input
                          className="srp-input-number"
                          type="number"
                          min="0"
                          max="2"
                          step="0.1"
                          value={route.temperature}
                          onChange={(e) => handleAdvancedRouteFieldChange(idx, "temperature", parseFloat(e.target.value) || 0.7)}
                        />
                      </div>
                    </div>

                    {/* Condition Group */}
                    <div className="srp-condition-section">
                      <div className="srp-condition-title">Conditions (Optional)</div>
                      <div className="srp-card-grid">
                        <div className="srp-form-group">
                          <label className="srp-label">Chapter Tag</label>
                          <select
                            className="srp-select"
                            value={condition.chapterTag || ""}
                            onChange={(e) => handleAdvancedRouteWhenChange(idx, "chapterTag", e.target.value)}
                          >
                            <option value="">(any)</option>
                            <option value="opening">opening</option>
                            <option value="buildup">buildup</option>
                            <option value="climax">climax</option>
                            <option value="aftermath">aftermath</option>
                            <option value="transit">transit</option>
                            <option value="filler">filler</option>
                          </select>
                        </div>

                        <div className="srp-form-group">
                          <label className="srp-label">Mode</label>
                          <input
                            className="srp-input-text"
                            type="text"
                            value={condition.mode || ""}
                            placeholder="e.g. spot-fix"
                            onChange={(e) => handleAdvancedRouteWhenChange(idx, "mode", e.target.value)}
                          />
                        </div>

                        <div className="srp-form-group">
                          <label className="srp-label">Intent Tag</label>
                          <input
                            className="srp-input-text"
                            type="text"
                            value={condition.intentTag || ""}
                            placeholder="e.g. action"
                            onChange={(e) => handleAdvancedRouteWhenChange(idx, "intentTag", e.target.value)}
                          />
                        </div>

                        <div className="srp-form-group">
                          <label className="srp-label">Chapter Range</label>
                          <div className="srp-range-inputs">
                            <input
                              className="srp-input-number"
                              type="number"
                              placeholder="From"
                              value={range.from ?? ""}
                              onChange={(e) => handleAdvancedRouteChapterRangeChange(idx, "from", e.target.value)}
                            />
                            <span className="srp-range-sep">to</span>
                            <input
                              className="srp-input-number"
                              type="number"
                              placeholder="To"
                              value={range.to ?? ""}
                              onChange={(e) => handleAdvancedRouteChapterRangeChange(idx, "to", e.target.value)}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              className="srp-btn-secondary"
              type="button"
              onClick={handleAddAdvancedRoute}
              style={{ marginTop: "12px", width: "100%" }}
            >
              + Add route
            </button>

            {/* Defaults Section */}
            <div className="srp-defaults-section">
              <h4 className="srp-section-title">System Defaults</h4>
              <div className="srp-card-grid">
                <div className="srp-form-group">
                  <label className="srp-label">Default Model</label>
                  <select
                    className="srp-select"
                    value={modelKey(draft.defaults.provider, draft.defaults.model)}
                    onChange={(e) => {
                      const key = e.target.value;
                      const idx = key.indexOf("::");
                      if (idx !== -1) {
                        const providerVal = key.slice(0, idx);
                        const modelVal = key.slice(idx + 2);
                        setDraft({
                          ...draft,
                          defaults: { ...draft.defaults, model: modelVal, provider: providerVal },
                        });
                      }
                    }}
                  >
                    {renderModelOptions(draft.defaults.provider, draft.defaults.model)}
                  </select>
                </div>

                <div className="srp-form-group">
                  <label className="srp-label">Default Temperature</label>
                  <input
                    className="srp-input-number"
                    type="number"
                    min="0"
                    max="2"
                    step="0.1"
                    value={draft.defaults.temperature}
                    onChange={(e) => setDraft({
                      ...draft,
                      defaults: { ...draft.defaults, temperature: parseFloat(e.target.value) || 0.7 },
                    })}
                  />
                </div>

                <div className="srp-form-group">
                  <label className="srp-label">Default Max Tokens</label>
                  <input
                    className="srp-input-number"
                    type="number"
                    min="1"
                    placeholder="(optional)"
                    value={draft.defaults.maxTokens || ""}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      setDraft({
                        ...draft,
                        defaults: { ...draft.defaults, maxTokens: isNaN(val) ? undefined : val },
                      });
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Prose model class lock section */}
            <div className="srp-defaults-section">
              <h4 className="srp-section-title">Style Consistency Guard</h4>
              <div className="srp-card-grid">
                <div className="srp-form-group">
                  <label className="srp-label">Prose Model Class Lock</label>
                  <select
                    className="srp-select"
                    value={draft.proseModelClass || ""}
                    onChange={(e) => setDraft({
                      ...draft,
                      proseModelClass: e.target.value === "" ? undefined : (e.target.value as ModelClass),
                    })}
                  >
                    <option value="">(None)</option>
                    <option value="opus">opus</option>
                    <option value="sonnet">sonnet</option>
                    <option value="mini">mini</option>
                  </select>
                </div>

                <div className="srp-form-group" style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "24px" }}>
                  <input
                    type="checkbox"
                    id="allowStyleClassMixing"
                    checked={draft.allowStyleClassMixing || false}
                    onChange={(e) => setDraft({
                      ...draft,
                      allowStyleClassMixing: e.target.checked,
                    })}
                  />
                  <label htmlFor="allowStyleClassMixing" className="srp-label" style={{ cursor: "pointer", margin: 0 }}>
                    Allow Style Class Mixing (Escape Hatch)
                  </label>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="srp-footer-actions">
        <button className="srp-btn-primary" onClick={handleSave}>
          Save
        </button>
      </div>
    </div>
  );
}
