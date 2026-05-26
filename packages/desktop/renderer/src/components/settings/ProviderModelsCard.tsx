import type { ModelEntry } from '../../../../shared/ipc-contract'

export interface ProviderModelsCardProps {
  providerId: string
  models: ModelEntry[]
}

export function ProviderModelsCard(_props: ProviderModelsCardProps) {
  return <div className="prov-card prov-models-card" />
}
