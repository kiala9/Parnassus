import { useEffect, useState } from "react";
import { CHAPTER_TAG_LABELS } from "@muses/writing-contracts";
import type { AgentName, ChapterTag, ModelRoute } from "@muses/writing-contracts";
import type { ComposerModelOption } from "../../utils/model-selection";
import { modelKey } from "../../utils/model-selection";
import { IconStar, IconX, IconChevronDown } from "../icons";

interface EditModelModalProps {
  meta: { agent: AgentName; muse: string; role: string };
  model: ModelRoute;
  isNew: boolean;
  modelOptions: ComposerModelOption[];
  onClose: () => void;
  onSave: (draft: ModelRoute) => void;
  onDelete: (id: string) => void;
}

const TAG_ENTRIES = Object.entries(CHAPTER_TAG_LABELS) as [ChapterTag, string][];

export function EditModelModal({
  meta,
  model,
  isNew,
  modelOptions,
  onClose,
  onSave,
  onDelete,
}: EditModelModalProps) {
  const [draft, setDraft] = useState<ModelRoute>(model);
  const [advOpen, setAdvOpen] = useState(false);

  useEffect(() => {
    // Capture phase + stopPropagation so Escape closes only this modal, not the
    // parent SettingsModal (which has its own bubble-phase document handler).
    // Matches AddModelModal / AddCustomProviderModal nested-modal isolation.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const currentKey = modelKey(draft.provider, draft.model);
  const knownKeys = new Set(modelOptions.map((o) => o.key));

  const onModelChange = (key: string) => {
    const i = key.indexOf("::");
    if (i === -1) return;
    setDraft((d) => ({ ...d, provider: key.slice(0, i), model: key.slice(i + 2) }));
  };

  const toggleTag = (tag: ChapterTag) =>
    setDraft((d) => ({
      ...d,
      tags: d.tags.includes(tag) ? d.tags.filter((t) => t !== tag) : [...d.tags, tag],
    }));

  return (
    <div className="rt-modal-backdrop" onMouseDown={onClose}>
      <div className="rt-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header className="rt-modal-header">
          <div className="rt-modal-title-wrap">
            <div className="rt-modal-title-row">
              <h3 className="rt-modal-title">{isNew ? "添加模型" : "编辑模型"}</h3>
              <button
                className={`rt-star-toggle${draft.primary ? " is-on" : ""}`}
                onClick={() => setDraft((d) => ({ ...d, primary: !d.primary }))}
                aria-pressed={draft.primary}
                aria-label={draft.primary ? "已设为主要模型" : "设为主要模型"}
              >
                <IconStar size={15} filled={draft.primary} />
              </button>
            </div>
            <span className="rt-modal-sub">
              {meta.muse} · {meta.role}
            </span>
          </div>
          <button className="settings-close" onClick={onClose} aria-label="关闭">
            <IconX size={11} />
          </button>
        </header>

        <div className="rt-modal-body">
          <div className="rt-modal-field">
            <label className="rt-modal-label" htmlFor="rt-model-select">
              模型
            </label>
            <div className="settings-select rt-modal-model-select">
              <select
                id="rt-model-select"
                value={currentKey}
                onChange={(e) => onModelChange(e.target.value)}
              >
                {!knownKeys.has(currentKey) && (
                  <option value={currentKey}>
                    {draft.provider}/{draft.model}（unavailable）
                  </option>
                )}
                {modelOptions.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.model.name}（{o.provider.label}）
                  </option>
                ))}
              </select>
              <IconChevronDown size={10} />
            </div>
          </div>

          <div className="rt-modal-field">
            <label className="rt-modal-label">叙事节拍</label>
            <div className="rt-tags-grid">
              {TAG_ENTRIES.map(([tag, label]) => (
                <button
                  key={tag}
                  className={`rt-tag-btn${draft.tags.includes(tag) ? " is-on" : ""}`}
                  onClick={() => toggleTag(tag)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <button
            className={`rt-adv-toggle${advOpen ? " is-open" : ""}`}
            onClick={() => setAdvOpen((o) => !o)}
          >
            <IconChevronDown size={11} className="rt-adv-chev" />
            <span>高级设置</span>
          </button>

          {advOpen && (
            <div className="rt-adv-body">
              <div className="rt-adv-field">
                <div className="rt-adv-label-row">
                  <label className="rt-modal-label">温度</label>
                  <span className="rt-adv-val">{draft.temperature.toFixed(2)}</span>
                </div>
                <input
                  className="settings-range"
                  type="range"
                  min="0"
                  max="2"
                  step="0.05"
                  value={draft.temperature}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, temperature: parseFloat(e.target.value) }))
                  }
                />
              </div>

              <div className="rt-adv-row-2">
                <div className="rt-adv-field">
                  <label className="rt-modal-label">上下文窗口</label>
                  <input
                    className="settings-input"
                    type="number"
                    min="0"
                    step="1000"
                    value={draft.contextWindow ?? ""}
                    onChange={(e) => {
                      const n = parseInt(e.target.value, 10);
                      setDraft((d) => ({ ...d, contextWindow: Number.isFinite(n) && n > 0 ? n : undefined }));
                    }}
                  />
                </div>
                <div className="rt-adv-field">
                  <label className="rt-modal-label">最大输出 Token 数</label>
                  <input
                    className="settings-input"
                    type="number"
                    min="0"
                    step="256"
                    value={draft.maxTokens ?? ""}
                    onChange={(e) => {
                      const n = parseInt(e.target.value, 10);
                      setDraft((d) => ({ ...d, maxTokens: Number.isFinite(n) && n > 0 ? n : undefined }));
                    }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <footer className="rt-modal-footer">
          {!isNew && (
            <button
              className="settings-btn-ghost rt-modal-delete"
              onClick={() => onDelete(draft.id)}
            >
              删除
            </button>
          )}
          <div className="rt-modal-footer-right">
            <button className="settings-btn-ghost" onClick={onClose}>
              取消
            </button>
            <button className="settings-btn-primary" onClick={() => onSave(draft)}>
              保存
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
