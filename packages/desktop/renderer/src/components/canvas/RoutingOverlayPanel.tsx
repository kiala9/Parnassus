import { useEffect, useMemo } from "react";
import { ROUTABLE_AGENTS, AGENT_META } from "@muses/writing-contracts";
import type { ModelRoute } from "@muses/writing-contracts";
import { useRoutingConfig } from "../../hooks/use-routing-config";
import { useProviders } from "../../hooks/use-providers";
import { useSettings } from "../../contexts/SettingsContext";
import { flattenEnabledModels, modelKey } from "../../utils/model-selection";
import { resolveModelIcon, isMonochromeModelIcon } from "../../utils/model-icon";
import { sortModels } from "../settings/routing-masonry";
import { IconStar, IconChevronRight } from "../icons";

interface Props {
  onClose: () => void;
}

/**
 * Read-only "what model does each agent call" overlay, dropped from the
 * top-bar 路由 button. Shares the live routing store with the Settings
 * routing page (useRoutingConfig). Agents with no configured models show a
 * static "uses the current conversation model" note (the pipeline resolver
 * falls back to global defaults; the copy is intentionally user-facing).
 */
export function RoutingOverlayPanel({ onClose }: Props) {
  const { config } = useRoutingConfig();
  const { profiles } = useProviders();
  const { openSettings } = useSettings();

  const nameByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of flattenEnabledModels(profiles)) map.set(opt.key, opt.model.name);
    return map;
  }, [profiles]);
  const resolveDisplayName = (m: ModelRoute) =>
    nameByKey.get(modelKey(m.provider, m.model)) ?? m.model;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest(".routing-popover") && !t?.closest(".util-btn-routing")) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [onClose]);

  const handleOpenSettings = () => {
    openSettings({ page: "routing" });
    onClose();
  };

  return (
    <div className="routing-popover" role="dialog" aria-label="模型路由">
      <header className="rtp-head">
        <div className="rtp-head-title">模型路由</div>
        <div className="rtp-head-sub">各智能体当前调用的模型</div>
      </header>
      <div className="rtp-list">
        {ROUTABLE_AGENTS.map((agent) => {
          const role = AGENT_META[agent].role;
          const models = config?.agents?.[agent]?.models ?? [];
          return (
            <div className="rtp-agent" key={agent}>
              <div className="rtp-agent-head">
                <span className="rtp-agent-muse">{role}</span>
              </div>
              <div className="rtp-models">
                {models.length === 0 ? (
                  <span className="rtp-empty">使用当前对话模型</span>
                ) : (
                  sortModels(models).map((m) => {
                    const mk = modelKey(m.provider, m.model);
                    const icon = resolveModelIcon(mk);
                    const mono = isMonochromeModelIcon(mk);
                    return (
                      <span className={`rtp-model${m.primary ? " is-primary" : ""}`} key={m.id}>
                        {icon ? (
                          <img
                            className={`rtp-logo${mono ? " is-mono" : ""}`}
                            src={icon}
                            alt=""
                            width={15}
                            height={15}
                          />
                        ) : (
                          <span className="rtp-logo-fallback" />
                        )}
                        <span className="rtp-model-name">{resolveDisplayName(m)}</span>
                        {m.primary && (
                          <span className="rtp-star">
                            <IconStar size={11} filled />
                          </span>
                        )}
                      </span>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
      <button className="rtp-link" onClick={handleOpenSettings} type="button">
        <span>在设置中编辑路由</span>
        <IconChevronRight size={13} />
      </button>
    </div>
  );
}
