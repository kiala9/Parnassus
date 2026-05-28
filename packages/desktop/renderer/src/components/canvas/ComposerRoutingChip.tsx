import { useState, useMemo } from "react";
import { useRoutingConfig } from "../../hooks/use-routing-config";
import { MAIN_AGENTS } from "../settings/routing-main-agents";
import { IconGitBranch } from "../icons";
import type { ModelClass } from "@muses/writing-contracts";

interface Props {
  onOpenSettings: () => void;
}

function localModelClassOf(model: string): ModelClass | undefined {
  if (!model) return undefined;
  
  let bare = model;
  const slash = model.indexOf("/");
  if (slash > 0) bare = model.slice(slash + 1);
  const colon = model.indexOf(":");
  if (colon > 0) bare = model.slice(colon + 1);
  
  const map: Record<string, ModelClass> = {
    "claude-opus-4": "opus",
    "claude-opus-4-5": "opus",
    "claude-opus-4-7": "opus",
    "claude-opus-4-1": "opus",
    "claude-sonnet-4": "sonnet",
    "claude-sonnet-4-5": "sonnet",
    "claude-sonnet-3-7": "sonnet",
    "claude-sonnet-3-5": "sonnet",
    "claude-haiku-4": "mini",
    "claude-haiku-4.5": "mini",
    "claude-haiku-3-5": "mini",
    "claude-haiku-3": "mini",
    "gpt-5": "opus",
    "o3": "opus",
    "o1": "opus",
    "gpt-4o": "sonnet",
    "gpt-4-turbo": "sonnet",
    "gpt-4.1": "sonnet",
    "gpt-4o-mini": "mini",
    "gpt-4.1-mini": "mini",
    "o3-mini": "mini",
    "o4-mini": "mini",
    "gpt-5-mini": "mini",
    "gemini-2.5-pro": "opus",
    "gemini-1.5-pro": "sonnet",
    "gemini-2.5-flash": "mini",
    "gemini-1.5-flash": "mini",
    "deepseek-v3": "sonnet",
    "deepseek-v3-flash": "mini",
    "deepseek-chat": "sonnet",
    "deepseek-reasoner": "opus",
    "deepseek-flash": "mini",
    "deepseek-thinking": "opus",
    "deepseek-v4-flash": "mini",
    "deepseek-v4-pro": "opus",
    "qwen-max": "sonnet",
    "qwen-plus": "sonnet",
    "qwen-turbo": "mini",
    "qwen3-max": "sonnet",
    "qwen3-coder": "sonnet",
    "qwen3:14b": "mini",
    "llama3.2:8b": "mini",
    "14b": "mini",
    "8b": "mini",
    "mock-opus": "opus",
    "mock-sonnet": "sonnet",
    "mock-mini": "mini",
  };
  
  return map[bare];
}

function classOfModel(model: string): ModelClass {
  const cls = localModelClassOf(model);
  return cls ?? "sonnet";
}

export function ComposerRoutingChip({ onOpenSettings }: Props) {
  const { config } = useRoutingConfig();
  const [popover, setPopover] = useState(false);

  const summary = useMemo(() => {
    if (!config) return "routing: …";
    const defaultsClass = classOfModel(config.defaults.model);
    const overrides = config.routes
      .filter((r) => !r.when && MAIN_AGENTS.includes(r.agent as any))
      .map((r) => {
        const cls = classOfModel(r.model);
        return { agent: r.agent, cls, isDefault: cls === defaultsClass };
      })
      .filter((p) => !p.isDefault);

    if (overrides.length === 0) return `routing: all defaults (${defaultsClass})`;
    const head = overrides.slice(0, 2).map((o) => `${o.agent}→${o.cls}`).join(" · ");
    const tail = overrides.length > 2 ? ` · ${overrides.length - 2} more` : "";
    return `routing: ${head}${tail}`;
  }, [config]);

  return (
    <div className="composer-routing">
      <button
        className="composer-routing-chip"
        onClick={() => setPopover((p) => !p)}
        type="button"
      >
        <IconGitBranch size={12} className="composer-routing-icon" style={{ opacity: 0.8 }} />
        <span>{summary}</span>
      </button>
      {popover && config && (
        <div className="composer-routing-pop">
          {MAIN_AGENTS.map((a) => {
            const r = config.routes.find((x) => x.agent === a && !x.when);
            const model = r?.model ?? config.defaults.model;
            const provider = r?.provider ?? config.defaults.provider;
            return (
              <div key={a} className="composer-routing-pop-row">
                <span className="crp-agent">{a}</span>
                <span className="crp-model">{provider}/{model}</span>
              </div>
            );
          })}
          <button className="crp-link" onClick={onOpenSettings} type="button">
            Manage in Settings
          </button>
        </div>
      )}
    </div>
  );
}
