import { useCallback, useEffect, useRef, useState } from "react";
import type { CodexEntry, CodexKind } from "@muses/writing-contracts";
import { useCodex } from "../hooks/useCodex.js";
import { CodexEntryModal } from "../CodexEntryModal.js";
import "./CodexTab.css";

const KIND_LABEL: Record<CodexKind, string> = {
  character: "角色",
  world_rule: "世界规则",
  cheat: "金手指",
  hook: "伏笔",
  secret: "秘密",
  glossary: "词条",
};
const KIND_ORDER: CodexKind[] = ["character", "world_rule", "cheat", "glossary"];

export function CodexTab({ bookId }: { bookId: string | null }) {
  const { entries, loading, seed } = useCodex(bookId);
  const [selected, setSelected] = useState<CodexEntry | null>(null);
  const [seedError, setSeedError] = useState<string | null>(null);
  const seededBookRef = useRef<string | null>(null);

  const seedEmptyCodex = useCallback(() => {
    if (!bookId) return;
    if (seededBookRef.current === bookId) return;
    seededBookRef.current = bookId;
    setSeedError(null);
    void seed().catch((err: unknown) => {
      if (seededBookRef.current === bookId) {
        seededBookRef.current = null;
      }
      setSeedError(err instanceof Error ? err.message : String(err));
    });
  }, [bookId, seed]);

  useEffect(() => {
    if (loading || entries.length > 0) return;
    seedEmptyCodex();
  }, [entries.length, loading, seedEmptyCodex]);

  if (loading) return <div className="codex-tab codex-tab-loading">载入中…</div>;
  if (seedError && entries.length === 0) {
    return (
      <div className="codex-tab codex-tab-empty">
        <div>Codex 自动初始化失败</div>
        <button type="button" onClick={seedEmptyCodex}>重试</button>
      </div>
    );
  }
  if (entries.length === 0) {
    return <div className="codex-tab codex-tab-empty">暂无 Codex 词条</div>;
  }

  const byKind = KIND_ORDER
    .map((k) => ({ kind: k, items: entries.filter((e) => e.kind === k) }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="codex-tab">
      {byKind.map((g) => (
        <section key={g.kind} className="codex-group">
          <h4 className="codex-group-h">
            {KIND_LABEL[g.kind]} <span className="codex-group-n">{g.items.length}</span>
          </h4>
          <ul className="codex-list">
            {g.items.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  className="codex-entry"
                  onClick={() => setSelected(e)}
                >
                  <span className="codex-k">{e.name}</span>
                  <span className="codex-v">v{e.version}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {selected && bookId && (
        <CodexEntryModal
          bookId={bookId}
          entry={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
