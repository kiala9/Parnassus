/** Shared endpoint and identity policy for Antigravity OAuth/catalog/runtime calls. */
const DEFAULT_ANTIGRAVITY_VERSION = '1.21.9'

export const ANTIGRAVITY_DAILY_ENDPOINT =
  'https://daily-cloudcode-pa.googleapis.com'
export const ANTIGRAVITY_PRODUCTION_ENDPOINT =
  'https://cloudcode-pa.googleapis.com'
export const ANTIGRAVITY_LEGACY_SANDBOX_ENDPOINT =
  'https://daily-cloudcode-pa.sandbox.googleapis.com'
export const ANTIGRAVITY_AUTOPUSH_ENDPOINT =
  'https://autopush-cloudcode-pa.sandbox.googleapis.com'

function normalizeEndpoint(value: string): string {
  return value.replace(/\/+$/, '')
}

function isKnownEndpoint(value: string): boolean {
  return [
    ANTIGRAVITY_DAILY_ENDPOINT,
    ANTIGRAVITY_PRODUCTION_ENDPOINT,
    ANTIGRAVITY_LEGACY_SANDBOX_ENDPOINT,
    ANTIGRAVITY_AUTOPUSH_ENDPOINT,
  ].includes(value)
}

/**
 * Current Antigravity CLI uses the non-sandbox daily endpoint. Keep the old
 * sandbox/autopush hosts as compatibility fallbacks for previously persisted
 * profiles and accounts that have not moved yet.
 */
export function antigravityEndpointCandidates(explicitBaseUrl?: string): string[] {
  const explicit = explicitBaseUrl?.trim()
    ? normalizeEndpoint(explicitBaseUrl.trim())
    : undefined
  const ordered = [
    ...(explicit && !isKnownEndpoint(explicit) ? [explicit] : []),
    ANTIGRAVITY_DAILY_ENDPOINT,
    ANTIGRAVITY_PRODUCTION_ENDPOINT,
    ...(explicit ? [explicit] : []),
    ANTIGRAVITY_LEGACY_SANDBOX_ENDPOINT,
    ANTIGRAVITY_AUTOPUSH_ENDPOINT,
  ]
  return [...new Set(ordered)]
}

function antigravityPlatform(): 'MACOS' | 'WINDOWS' | 'LINUX' {
  if (process.platform === 'darwin') return 'MACOS'
  if (process.platform === 'win32') return 'WINDOWS'
  return 'LINUX'
}

function antigravityUserAgent(): string {
  const version =
    process.env.PI_AI_ANTIGRAVITY_VERSION || DEFAULT_ANTIGRAVITY_VERSION
  const os =
    process.platform === 'darwin'
      ? 'darwin'
      : process.platform === 'win32'
        ? 'windows'
        : 'linux'
  const arch = process.arch === 'x64' ? 'amd64' : process.arch
  return `antigravity/${version} ${os}/${arch}`
}

/** Identity headers shared by OAuth discovery, catalog, and generation calls. */
export function getAntigravityHeaders(): Record<string, string> {
  return {
    'User-Agent': antigravityUserAgent(),
    'X-Goog-Api-Client': 'google-cloud-sdk vscode_cloudshelleditor/0.1',
    'Client-Metadata': JSON.stringify({
      ideType: 'ANTIGRAVITY',
      platform: antigravityPlatform(),
      pluginType: 'GEMINI',
    }),
  }
}
