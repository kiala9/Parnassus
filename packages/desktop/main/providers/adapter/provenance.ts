/**
 * Machine-checked provenance for vendored/ported upstream sources.
 * Package metadata reports MIT; no LICENSE file was packaged in the
 * downloaded npm tarballs — do not claim otherwise.
 */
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
