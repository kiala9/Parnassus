/**
 * Machine-checked provenance for vendored/ported upstream sources.
 * Package metadata reports MIT; no LICENSE file was packaged in the
 * downloaded npm tarballs — do not claim otherwise.
 */
import { createHash } from 'node:crypto'

export interface ProvenanceDeclaration {
  readonly localPath: string
  readonly upstreamPackage: string
  readonly upstreamVersion: string
  readonly repository: string
  readonly repositoryDirectory: string
  readonly license: 'MIT'
  readonly sourcePath: string
  readonly tarballShasum: string
  /** True only when a LICENSE file was present in the npm package. */
  readonly licenseFilePackaged: false
}

export const COMPAT_PROVENANCE: readonly ProvenanceDeclaration[] = [
  {
    localPath: 'main/providers/adapter/compat/xai/device-code.ts',
    upstreamPackage: '@earendil-works/pi-ai',
    upstreamVersion: '0.80.10',
    repository: 'https://github.com/earendil-works/pi.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/auth/oauth/device-code.js',
    tarballShasum: '97e8a4c1a005dbeef193a2074754b173d88c5a78',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/xai/xai-oauth.ts',
    upstreamPackage: '@earendil-works/pi-ai',
    upstreamVersion: '0.80.10',
    repository: 'https://github.com/earendil-works/pi.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/auth/oauth/xai.js',
    tarballShasum: '97e8a4c1a005dbeef193a2074754b173d88c5a78',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/antigravity/pkce.ts',
    upstreamPackage: '@mariozechner/pi-ai',
    upstreamVersion: '0.70.6',
    repository: 'https://github.com/badlogic/pi-mono.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/utils/oauth/pkce.js',
    tarballShasum: '600d04c6bbbe296c6374d46a7c22cd9baacbf4a4',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/antigravity/oauth-page.ts',
    upstreamPackage: '@mariozechner/pi-ai',
    upstreamVersion: '0.70.6',
    repository: 'https://github.com/badlogic/pi-mono.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/utils/oauth/oauth-page.js',
    tarballShasum: '600d04c6bbbe296c6374d46a7c22cd9baacbf4a4',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/antigravity/antigravity-oauth.ts',
    upstreamPackage: '@mariozechner/pi-ai',
    upstreamVersion: '0.70.6',
    repository: 'https://github.com/badlogic/pi-mono.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/utils/oauth/google-antigravity.js',
    tarballShasum: '600d04c6bbbe296c6374d46a7c22cd9baacbf4a4',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/google-gemini-cli/google-gemini-cli.ts',
    upstreamPackage: '@mariozechner/pi-ai',
    upstreamVersion: '0.70.6',
    repository: 'https://github.com/badlogic/pi-mono.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/providers/google-gemini-cli.js',
    tarballShasum: '600d04c6bbbe296c6374d46a7c22cd9baacbf4a4',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/google-gemini-cli/convert-messages.ts',
    upstreamPackage: '@mariozechner/pi-ai',
    upstreamVersion: '0.70.6',
    repository: 'https://github.com/badlogic/pi-mono.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/providers/google-shared.js',
    tarballShasum: '600d04c6bbbe296c6374d46a7c22cd9baacbf4a4',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/google-gemini-cli/headers-util.ts',
    upstreamPackage: '@mariozechner/pi-ai',
    upstreamVersion: '0.70.6',
    repository: 'https://github.com/badlogic/pi-mono.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/utils/headers.js',
    tarballShasum: '600d04c6bbbe296c6374d46a7c22cd9baacbf4a4',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/google-gemini-cli/sanitize.ts',
    upstreamPackage: '@mariozechner/pi-ai',
    upstreamVersion: '0.70.6',
    repository: 'https://github.com/badlogic/pi-mono.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/utils/sanitize-unicode.js',
    tarballShasum: '600d04c6bbbe296c6374d46a7c22cd9baacbf4a4',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/google-gemini-cli/simple-options.ts',
    upstreamPackage: '@mariozechner/pi-ai',
    upstreamVersion: '0.70.6',
    repository: 'https://github.com/badlogic/pi-mono.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/providers/simple-options.js',
    tarballShasum: '600d04c6bbbe296c6374d46a7c22cd9baacbf4a4',
    licenseFilePackaged: false,
  },
  {
    localPath: 'main/providers/adapter/compat/google-gemini-cli/register.ts',
    upstreamPackage: '@mariozechner/pi-ai',
    upstreamVersion: '0.70.6',
    repository: 'https://github.com/badlogic/pi-mono.git',
    repositoryDirectory: 'packages/ai',
    license: 'MIT',
    sourcePath: 'dist/providers/google-gemini-cli.js',
    tarballShasum: '600d04c6bbbe296c6374d46a7c22cd9baacbf4a4',
    licenseFilePackaged: false,
  },
]

/**
 * Independent approved-tuple lock (#94799). Digests are fixed string literals
 * derived from the exact field tuple — never computed from COMPAT_PROVENANCE at
 * assert time, so in-place or source tamper of the declaration table fails
 * until these literals are deliberately updated.
 */
export const APPROVED_COMPAT_PROVENANCE_DIGESTS: Readonly<
  Record<string, string>
> = Object.freeze({
  'main/providers/adapter/compat/xai/device-code.ts':
    'ba0afc5cce1fcc01f46b294b7841bd7d41d9795b0fbfd26c22a1d72a6b8dc8f2',
  'main/providers/adapter/compat/xai/xai-oauth.ts':
    '1fb0e32451aca8864c3cd45f1ba1d93f25bc14790eee66d29b0f74508dd57aaf',
  'main/providers/adapter/compat/antigravity/pkce.ts':
    'b2bda0b4466b14d63294ae84e3706bad3571dc1d1358d36b4bcbada74534876c',
  'main/providers/adapter/compat/antigravity/oauth-page.ts':
    'bac183bd6765787831879153f3544d8906e8a0d4ccec8016e1e6f460c431ae23',
  'main/providers/adapter/compat/antigravity/antigravity-oauth.ts':
    'c28e1c2dc024eb6af4bceedf90704ce5990d459c6777f4d9438a6c1417c4991d',
  'main/providers/adapter/compat/google-gemini-cli/google-gemini-cli.ts':
    '89260c771326a6252f19e9bd4a3ce8d5d673ab4c2078c4aaf6d6c59806828c9e',
  'main/providers/adapter/compat/google-gemini-cli/convert-messages.ts':
    '5707f5e90bb61442e25c03219f86e9aa855bd1e07b419e3f17d3d9b647e120ef',
  'main/providers/adapter/compat/google-gemini-cli/headers-util.ts':
    'af21a591ac9e81811829a65789c0da621d29f9ac7cce4715df236fe0e504f2e5',
  'main/providers/adapter/compat/google-gemini-cli/sanitize.ts':
    '44d511fe8c65311aa67042ea9ecbed5a9a188140068f22a4a5d3248afee21e87',
  'main/providers/adapter/compat/google-gemini-cli/simple-options.ts':
    'ba0fd5e4ee88b25d4ae1788126b9fd5b0b484b421b38f2fb1720561d89b99a53',
  'main/providers/adapter/compat/google-gemini-cli/register.ts':
    '01e781be813818971606b8f87f928bcfb090e30478e0a5b6e387f7745928e15a',
})

const REQUIRED_FIELDS: ReadonlyArray<keyof ProvenanceDeclaration> = [
  'localPath',
  'upstreamPackage',
  'upstreamVersion',
  'repository',
  'repositoryDirectory',
  'license',
  'sourcePath',
  'tarballShasum',
  'licenseFilePackaged',
]

/** Stable digest over the full exact-tuple field set for one declaration. */
export function digestProvenanceDeclaration(
  decl: ProvenanceDeclaration,
): string {
  const payload = [
    decl.localPath,
    decl.upstreamPackage,
    decl.upstreamVersion,
    decl.repository,
    decl.repositoryDirectory,
    decl.license,
    decl.sourcePath,
    decl.tarballShasum,
    String(decl.licenseFilePackaged),
  ].join('\0')
  return createHash('sha256').update(payload).digest('hex')
}

export function assertProvenanceComplete(
  declarations: readonly ProvenanceDeclaration[] = COMPAT_PROVENANCE,
  options: {
    readonly compatRoot?: string
    readonly existingFiles?: readonly string[]
  } = {},
): void {
  for (const decl of declarations) {
    for (const field of REQUIRED_FIELDS) {
      const value = decl[field]
      if (value === undefined || value === null || value === '') {
        throw new Error(
          `ProvenanceMissingField: ${decl.localPath ?? '<unknown>'} missing ${field}`,
        )
      }
    }
    if (decl.license !== 'MIT') {
      throw new Error(`ProvenanceLicense: ${decl.localPath} must declare MIT`)
    }
    if (decl.licenseFilePackaged !== false) {
      throw new Error(
        `ProvenanceLicenseFile: ${decl.localPath} must not claim a packaged LICENSE file`,
      )
    }
    if (!/^[a-f0-9]{40}$/i.test(decl.tarballShasum)) {
      throw new Error(
        `ProvenanceShasum: ${decl.localPath} tarballShasum must be a 40-char hex sha1`,
      )
    }

    // Exact approved tuple via independent digest lock — never compare
    // declarations to COMPAT_PROVENANCE (self-compare hole #94799).
    const normalizedPath = decl.localPath.replace(/\\/g, '/')
    const approvedDigest = APPROVED_COMPAT_PROVENANCE_DIGESTS[normalizedPath]
    if (!approvedDigest) {
      throw new Error(
        `ProvenanceAltered: ${decl.localPath} is not in the approved manifest`,
      )
    }
    const actualDigest = digestProvenanceDeclaration(decl)
    if (actualDigest !== approvedDigest) {
      throw new Error(
        `ProvenanceAltered: ${decl.localPath} exact tuple does not match approved digest`,
      )
    }
  }

  const declared = new Set(declarations.map((d) => d.localPath.replace(/\\/g, '/')))
  const files =
    options.existingFiles
    ?? listCompatSourceFiles(options.compatRoot)
  for (const file of files) {
    const normalized = file.replace(/\\/g, '/')
    if (!declared.has(normalized)) {
      throw new Error(`ProvenanceUndeclaredFile: ${normalized}`)
    }
  }
  for (const decl of declarations) {
    const normalized = decl.localPath.replace(/\\/g, '/')
    if (!files.map((f) => f.replace(/\\/g, '/')).includes(normalized)) {
      throw new Error(`ProvenanceMissingOnDisk: ${normalized}`)
    }
  }
}

function listCompatSourceFiles(compatRoot?: string): string[] {
  // Lazy fs import keeps the pure field-check path usable in unit tests that
  // pass `existingFiles` explicitly.
  const { readdirSync, statSync, existsSync } = require('node:fs') as typeof import('node:fs')
  const { join, relative } = require('node:path') as typeof import('node:path')
  const root = compatRoot ?? join(__dirname, 'compat')
  if (!existsSync(root)) return []
  const out: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      const st = statSync(full)
      if (st.isDirectory()) {
        walk(full)
        continue
      }
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
      const rel = relative(join(__dirname, '..', '..', '..'), full).replace(/\\/g, '/')
      out.push(rel)
    }
  }
  walk(root)
  return out.sort()
}
