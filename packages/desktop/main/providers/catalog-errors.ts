/**
 * Public catalog failure classification (Task 1B).
 * Category union SSOT: shared/catalog-types.ts
 */
import type { CatalogErrorCategory } from '../../shared/catalog-types'

export type { CatalogErrorCategory } from '../../shared/catalog-types'

export interface ClassifyCatalogErrorInput {
  readonly status?: number
  readonly body?: string
  readonly networkError?: unknown
  readonly protocolError?: string
  readonly aborted?: boolean
}

function isQuotaWording(body: string): boolean {
  return (
    body.includes('insufficient_quota')
    || body.includes('quota_exceeded')
    || body.includes('quota exceeded')
    || body.includes('exceeded your current quota')
  )
}

export function classifyCatalogError(input: ClassifyCatalogErrorInput): CatalogErrorCategory {
  if (input.aborted || input.networkError !== undefined) {
    return 'network'
  }
  if (input.protocolError) {
    return 'protocol'
  }

  const status = input.status
  const body = (input.body ?? '').toLowerCase()

  // Explicit quota signals take precedence over generic 403/429 buckets.
  if (isQuotaWording(body) || status === 402) {
    return 'quota'
  }

  if (status === 401) return 'auth'
  if (status === 403) return 'permission'
  if (status === 429) return 'rate-limit'
  if (status === 404 || status === 501 || status === 405) return 'unsupported'

  if (status !== undefined && status >= 500) return 'protocol'
  if (status !== undefined && status >= 400) return 'protocol'

  return 'protocol'
}
