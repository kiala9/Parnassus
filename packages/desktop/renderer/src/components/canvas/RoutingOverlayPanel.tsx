import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { ROUTABLE_AGENTS, AGENT_META } from "@muses/writing-contracts";
import type { AgentName, ModelRoute } from "@muses/writing-contracts";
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

type View = "overview" | "details";

/**
 * "模型路由" overlay dropped from the top-bar 路由 button (Routing Overlay v2).
 *
 * Two views over the live routing store (useRoutingConfig):
 *  - Overview: the default model at the center of a ritual ring; the ring holds
 *    only the muses that inherit that default (agents with no custom route).
 *  - Details: an agent-centric timeline; custom agents list their model rows
 *    (primary first), inherited agents read "Use as Default.".
 * Clicking a ring chip drills into Details focused on that agent; Esc / the
 * header chevron steps back to Overview.
 */
export function RoutingOverlayPanel({ onClose }: Props) {
  const { config } = useRoutingConfig();
  const { profiles } = useProviders();
  const { openSettings } = useSettings();
  const [view, setView] = useState<View>("overview");
  const [focused, setFocused] = useState<AgentName | null>(null);

  const nameByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of flattenEnabledModels(profiles)) map.set(opt.key, opt.model.name);
    return map;
  }, [profiles]);
  const resolveName = (provider: string, model: string) =>
    nameByKey.get(modelKey(provider, model)) ?? model;

  const entries = useMemo(
    () =>
      ROUTABLE_AGENTS.map((agent) => {
        const models = config?.agents?.[agent]?.models ?? [];
        return { agent, label: AGENT_META[agent].role, models, inherited: models.length === 0 };
      }),
    [config],
  );
  const inheritedAgents = entries.filter((e) => e.inherited);
  const customCount = entries.length - inheritedAgents.length;

  const defaults = config?.defaults ?? null;
  const defaultKey = defaults ? modelKey(defaults.provider, defaults.model) : "";
  const defaultName = defaults ? resolveName(defaults.provider, defaults.model) : "—";
  const defaultIcon = defaultKey ? resolveModelIcon(defaultKey) : null;
  const defaultMono = defaultKey ? isMonochromeModelIcon(defaultKey) : false;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (view === "details") setView("overview");
      else onClose();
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
  }, [onClose, view]);

  const handleOpenSettings = () => {
    openSettings({ page: "routing" });
    onClose();
  };

  const renderModelRow = (m: ModelRoute) => {
    const mk = modelKey(m.provider, m.model);
    const icon = resolveModelIcon(mk);
    const mono = isMonochromeModelIcon(mk);
    return (
      <span className={`rtp-model${m.primary ? " is-primary" : ""}`} key={m.id}>
        {icon ? (
          <img className={`rtp-logo${mono ? " is-mono" : ""}`} src={icon} alt="" width={15} height={15} />
        ) : (
          <span className="rtp-logo-fallback" />
        )}
        <span className="rtp-model-name">{resolveName(m.provider, m.model)}</span>
        {m.primary && (
          <span className="rtp-star">
            <IconStar size={11} filled />
          </span>
        )}
      </span>
    );
  };

  return (
    <div className="routing-popover" data-view={view} role="dialog" aria-label="模型路由">
      <header className="rtp-head">
        {view === "details" ? (
          <button className="rtp-back" type="button" onClick={() => setView("overview")}>
            <IconChevronRight size={14} />
            <span>模型路由</span>
          </button>
        ) : (
          <>
            <div className="rtp-head-titles">
              <div className="rtp-head-title">模型路由</div>
              <div className="rtp-head-sub">各智能体当前调用的模型</div>
            </div>
            {/* Permanent entry to the details timeline. The ring only carries
                inherited agents, so once everything is custom-routed there are
                no chips to drill through — this keeps the vertical view reachable. */}
            <button
              className="rtp-detail-toggle"
              type="button"
              onClick={() => setView("details")}
              title="查看全部智能体路由"
            >
              <span>详细</span>
              <IconChevronRight size={13} />
            </button>
          </>
        )}
      </header>

      {view === "overview" ? (
        <div className="rtp-overview">
          <div className="rtp-ring">
            <div className="rtp-ring-track" aria-hidden="true" />
            <span className="rtp-broadcast" aria-hidden="true" />
            <span className="rtp-broadcast rtp-broadcast-2" aria-hidden="true" />
            {inheritedAgents.map((e, i) => {
              const angle = (-90 + (360 / Math.max(1, inheritedAgents.length)) * i) * (Math.PI / 180);
              const cos = Math.cos(angle);
              const sin = Math.sin(angle);
              const dx = Math.round(104 * cos);
              const dy = Math.round(104 * sin);
              // Stable per-pill pseudo-random (no Math.random → no re-roll on re-render)
              // drives the idle radial-float wave: amplitude / period / phase all differ.
              const rand = (n: number) => {
                const x = Math.sin(n * 127.1 + 0.7) * 43758.5453;
                return x - Math.floor(x);
              };
              return (
                <button
                  key={e.agent}
                  className="rtp-chip"
                  style={
                    {
                      "--dx": `${dx}px`,
                      "--dy": `${dy}px`,
                      "--ux": cos.toFixed(4),
                      "--uy": sin.toFixed(4),
                      "--wamp": `${(3 + rand(i + 1) * 5).toFixed(2)}px`,
                      "--wdur": `${(2.6 + rand(i + 13) * 2.2).toFixed(2)}s`,
                      "--wdelay": `${(-(rand(i + 7) * 5)).toFixed(2)}s`,
                      "--i": i,
                    } as CSSProperties
                  }
                  onClick={() => {
                    setFocused(e.agent);
                    setView("details");
                  }}
                  title={`${e.label} · 继承默认`}
                >
                  {e.label}
                </button>
              );
            })}
            <div className="rtp-ring-center">
              <span className="rtp-center-id" key={defaultKey || defaultName}>
                {defaultIcon ? (
                  <img
                    className={`rtp-center-logo${defaultMono ? " is-mono" : ""}`}
                    src={defaultIcon}
                    alt=""
                    width={28}
                    height={28}
                  />
                ) : (
                  <span className="rtp-center-logo rtp-logo-fallback" />
                )}
                <span className="rtp-center-name">
                  {defaultName}
                  <IconStar size={10} filled />
                </span>
              </span>
              <span className="rtp-center-meta">
                默认 · {inheritedAgents.length} inherited · {customCount} custom
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="rtp-details">
          {defaultIcon && (
            <img
              className={`rtp-watermark${defaultMono ? " is-mono" : ""}`}
              src={defaultIcon}
              alt=""
              aria-hidden="true"
            />
          )}
          <div className="rtp-details-status">default model inherited</div>
          <ol className="rtp-timeline">
            {entries.map((e, i) => (
              <li
                className={`rtp-tl-node${e.agent === focused ? " is-focused" : ""}${
                  e.inherited ? " is-inherited" : ""
                }`}
                key={e.agent}
                style={{ "--i": i } as CSSProperties}
              >
                <div className="rtp-tl-agent">
                  <span className="rtp-tl-dot" />
                  <span className="rtp-tl-label">{e.label}</span>
                </div>
                <div className="rtp-tl-rows">
                  {e.inherited ? (
                    <span className="rtp-tl-default">Use as Default.</span>
                  ) : (
                    sortModels(e.models).map(renderModelRow)
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      <button className="rtp-link" onClick={handleOpenSettings} type="button">
        <span>在设置中编辑路由</span>
        <IconChevronRight size={13} />
      </button>
    </div>
  );
}
