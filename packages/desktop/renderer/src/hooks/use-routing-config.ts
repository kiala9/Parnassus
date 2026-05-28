import { useEffect, useState, useCallback } from "react";
import type { RouterConfig } from "@muses/writing-contracts";

export function useRoutingConfig() {
  const [config, setConfig] = useState<RouterConfig | null>(null);

  const refresh = useCallback(async () => {
    const next = await window.muses?.routing?.get();
    if (next) setConfig(next);
  }, []);

  useEffect(() => {
    void refresh();
    const off = window.muses?.routing?.onUpdated?.((cfg) => setConfig(cfg));
    return off;
  }, [refresh]);

  const save = useCallback(async (next: RouterConfig) => {
    await window.muses?.routing?.set(next);
    setConfig(next);
  }, []);

  return { config, refresh, save };
}
