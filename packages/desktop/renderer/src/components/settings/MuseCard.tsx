import { Fragment } from "react";
import type { CSSProperties } from "react";
import type { AgentName, ModelRoute } from "@muses/writing-contracts";
import { resolveModelIcon, isMonochromeModelIcon } from "../../utils/model-icon";
import { modelKey } from "../../utils/model-selection";
import { IconPlus, IconEdit } from "../icons";
import { sortModels, modelMeta, type AgentCard } from "./routing-masonry";

interface MuseCardProps {
  card: AgentCard;
  resolveDisplayName: (m: ModelRoute) => string;
  onAddModel: (agent: AgentName) => void;
  onEditModel: (agent: AgentName, id: string) => void;
}

export function MuseCard({ card, resolveDisplayName, onAddModel, onEditModel }: MuseCardProps) {
  const roleStyle: CSSProperties = {
    color: `color-mix(in oklch, ${card.tone} 72%, var(--text-2))`,
    background: `color-mix(in oklch, ${card.tone} 13%, transparent)`,
    borderColor: `color-mix(in oklch, ${card.tone} 26%, transparent)`,
  };
  return (
    <div className="rt-card">
      <div className="rt-card-head">
        <h3 className="rt-card-muse">{card.muse}</h3>
        <span className="rt-card-role" style={roleStyle}>{card.role}</span>
        {card.isPlaceholder && <span className="rt-card-placeholder">待设计部确认</span>}
        {card.models.length > 0 && !card.models.some((m) => m.primary) && (
          <span className="rt-card-fallback" title="无主要模型，未命中节拍时回退全局默认">
            回退默认
          </span>
        )}
      </div>
      {card.desc && <div className="rt-card-desc">{card.desc}</div>}
      <div className="rt-card-divider" />
      <div className="rt-card-models">
        {card.models.length === 0 && <div className="rt-card-empty">尚未配置模型</div>}
        {sortModels(card.models).map((m) => {
          const mk = modelKey(m.provider, m.model);
          const icon = resolveModelIcon(mk);
          const mono = isMonochromeModelIcon(mk);
          return (
            <button key={m.id} className="rt-model-row" onClick={() => onEditModel(card.agent, m.id)}>
              <span className="rt-model-row-glyph">
                {icon
                  ? <img className={`rt-logo-img${mono ? " is-mono" : ""}`} src={icon} alt="" width={26} height={26} />
                  : <span className="rt-logo-fallback" />}
              </span>
              <span className="rt-model-row-text">
                <span className="rt-model-row-name">{resolveDisplayName(m)}</span>
                <span className="rt-model-row-meta">
                  {modelMeta(m).map((seg, i) => (
                    <Fragment key={i}>
                      {i > 0 && <span className="rt-meta-dot">·</span>}
                      <span className={seg.primary ? "rt-meta-primary" : ""}>{seg.text}</span>
                    </Fragment>
                  ))}
                </span>
              </span>
              <span className="rt-model-row-edit"><IconEdit size={12} /></span>
            </button>
          );
        })}
      </div>
      <button className="rt-card-add" onClick={() => onAddModel(card.agent)}>
        <IconPlus size={11} />
        <span>添加模型</span>
      </button>
    </div>
  );
}
