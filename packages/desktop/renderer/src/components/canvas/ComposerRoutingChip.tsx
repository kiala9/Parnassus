import { useState, useMemo } from "react";
import { useRoutingConfig } from "../../hooks/use-routing-config";
import { MAIN_AGENTS } from "../settings/routing-main-agents";
import { IconGitBranch } from "../icons";
import type { ModelClass } from "@muses/writing-contracts";

interface Props {
  onOpenSettings: () => void;
}

import { modelClassOf } from "../../utils/model-classes";

export function ComposerRoutingChip({ onOpenSettings }: Props) {
  const { config } = useRoutingConfig();
  const [popover, setPopover] = useState(false);

  const summary = useMemo(() => {
    if (!config) return "routing: …";
    const defaultsClass = modelClassOf(config.defaults.model);
    const overrides = config.routes
      .filter((r) => !r.when && MAIN_AGENTS.includes(r.agent as any))
      .map((r) => {
        const cls = modelClassOf(r.model);
        return { agent: r.agent, cls, isDefault: cls === defaultsClass };
      })
      .filter((p) => !p.isDefault);

    if (overrides.length === 0) {
      return defaultsClass
        ? `routing: all defaults (${defaultsClass})`
        : `routing: all defaults (${config.defaults.model})`;
    }
    const head = overrides.slice(0, 2).map((o) => `${o.agent}→${o.cls ?? "—"}`).join(" · ");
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
