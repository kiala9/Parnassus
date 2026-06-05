import { useEffect, useState, useCallback } from "react";

export interface ContinuityAuditConfig {
  intervalChapters: number;
}

export function useContinuityAuditConfig() {
  const [config, setConfig] = useState<ContinuityAuditConfig | null>(null);

  const refresh = useCallback(async () => {
    const next = await window.muses?.continuityAudit?.get();
    if (next) setConfig(next);
  }, []);

  useEffect(() => {
    void refresh();
    const off = window.muses?.continuityAudit?.onUpdated?.((cfg) => setConfig(cfg));
    return off;
  }, [refresh]);

  const save = useCallback(async (next: ContinuityAuditConfig) => {
    await window.muses?.continuityAudit?.set(next);
    setConfig(next);
  }, []);

  return { config, refresh, save };
}
