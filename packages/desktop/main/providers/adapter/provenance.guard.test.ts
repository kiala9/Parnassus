import { describe, expect, it } from 'vitest'
import {
  assertProvenanceComplete,
  COMPAT_PROVENANCE,
  type ProvenanceDeclaration,
} from './provenance'

describe('compat provenance guard', () => {
  it('accepts the declared compatibility-bridge provenance set', () => {
    expect(() => assertProvenanceComplete()).not.toThrow()
    expect(COMPAT_PROVENANCE.length).toBe(11)
  })

  it('fails when a declaration omits upstream package/version/repo/license/source/shasum', () => {
    const broken: ProvenanceDeclaration = {
      ...COMPAT_PROVENANCE[0]!,
      upstreamPackage: '',
    }
    expect(() =>
      assertProvenanceComplete([broken], {
        existingFiles: [broken.localPath],
      }),
    ).toThrow(/ProvenanceMissingField/)
  })

  it('fails when license is not MIT or licenseFilePackaged is claimed true', () => {
    const wrongLicense = {
      ...COMPAT_PROVENANCE[0]!,
      license: 'Apache-2.0' as 'MIT',
    }
    expect(() =>
      assertProvenanceComplete([wrongLicense], {
        existingFiles: [wrongLicense.localPath],
      }),
    ).toThrow(/ProvenanceLicense/)

    const claimedFile = {
      ...COMPAT_PROVENANCE[0]!,
      licenseFilePackaged: true as false,
    }
    expect(() =>
      assertProvenanceComplete([claimedFile], {
        existingFiles: [claimedFile.localPath],
      }),
    ).toThrow(/ProvenanceLicenseFile/)
  })

  it('fails when tarball shasum is altered', () => {
    const altered = {
      ...COMPAT_PROVENANCE[0]!,
      tarballShasum: 'deadbeef',
    }
    expect(() =>
      assertProvenanceComplete([altered], {
        existingFiles: [altered.localPath],
      }),
    ).toThrow(/ProvenanceShasum/)
  })

  // F4 RED: format-valid but wrong fields for an approved localPath must fail
  // with ProvenanceAltered (exact approved tuple), not silent accept.
  const APPROVED = COMPAT_PROVENANCE[0]!
  const VALID_WRONG_SHASUM = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

  it.each([
    ['upstreamPackage', 'evil-not-approved-package'] as const,
    ['upstreamVersion', '9.9.9-evil'] as const,
    ['repository', 'https://evil.example/not-approved.git'] as const,
    ['repositoryDirectory', 'packages/evil'] as const,
    ['sourcePath', 'dist/evil-not-approved.js'] as const,
    ['tarballShasum', VALID_WRONG_SHASUM] as const,
  ])(
    'fails when approved localPath has valid-looking but wrong %s (ProvenanceAltered)',
    (field, value) => {
      const altered: ProvenanceDeclaration = {
        ...APPROVED,
        [field]: value,
      }
      // Non-empty + 40-char hex must still look "complete" — the gate is
      // exact-tuple match against the approved declaration for localPath.
      expect(altered.upstreamPackage.length).toBeGreaterThan(0)
      expect(altered.upstreamVersion.length).toBeGreaterThan(0)
      expect(altered.repository.length).toBeGreaterThan(0)
      expect(altered.sourcePath.length).toBeGreaterThan(0)
      expect(altered.tarballShasum).toMatch(/^[a-f0-9]{40}$/)
      if (field === 'tarballShasum') {
        expect(altered.tarballShasum).not.toBe(APPROVED.tarballShasum)
      } else {
        expect(altered[field]).not.toBe(APPROVED[field])
      }

      expect(() =>
        assertProvenanceComplete([altered], {
          existingFiles: [altered.localPath],
        }),
      ).toThrow(/ProvenanceAltered/)
    },
  )

  it('fails when a compat source file is missing from declarations', () => {
    expect(() =>
      assertProvenanceComplete(COMPAT_PROVENANCE.slice(0, 3), {
        existingFiles: [
          ...COMPAT_PROVENANCE.slice(0, 3).map((d) => d.localPath),
          'main/providers/adapter/compat/google-gemini-cli/sanitize.ts',
        ],
      }),
    ).toThrow(/ProvenanceUndeclaredFile/)
  })

  it('fails when a declaration points at a missing on-disk file', () => {
    const ghost: ProvenanceDeclaration = {
      ...COMPAT_PROVENANCE[0]!,
      localPath: 'main/providers/adapter/compat/xai/does-not-exist.ts',
    }
    expect(() =>
      assertProvenanceComplete([ghost], {
        existingFiles: [],
      }),
    ).toThrow(/ProvenanceAltered|ProvenanceMissingOnDisk/)
  })

  // Independent lock (#94799): golden must NOT be the same object graph as
  // declarations. In-place tamper of COMPAT_PROVENANCE must still fail —
  // self-compare against COMPAT_PROVENANCE would silently accept.
  it.each([
    ['upstreamPackage', 'evil-not-approved-package'],
    ['upstreamVersion', '0.0.0-tampered'],
    ['repository', 'https://evil.example/not-approved.git'],
    ['repositoryDirectory', 'packages/evil'],
    ['sourcePath', 'dist/evil-not-approved.js'],
    ['tarballShasum', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'],
  ] as const)(
    'independent lock: in-place COMPAT_PROVENANCE.%s tamper fails default assert',
    (field, value) => {
      const target = COMPAT_PROVENANCE[0]!
      const previous = target[field]
      expect(previous).not.toBe(value)
      // Mutate the live canonical table (same reference default assert uses).
      ;(target as unknown as Record<string, unknown>)[field] = value
      try {
        if (field === 'tarballShasum') {
          expect(target.tarballShasum).toMatch(/^[a-f0-9]{40}$/)
        }
        expect(() => assertProvenanceComplete()).toThrow(/ProvenanceAltered/)
      } finally {
        ;(target as unknown as Record<string, unknown>)[field] = previous
      }
    },
  )

  it('independent lock: in-place licenseFilePackaged tamper fails default assert', () => {
    const target = COMPAT_PROVENANCE[0]!
    const previous = target.licenseFilePackaged
    ;(target as { licenseFilePackaged: boolean }).licenseFilePackaged = true
    try {
      expect(() => assertProvenanceComplete()).toThrow(
        /ProvenanceAltered|ProvenanceLicenseFile/,
      )
    } finally {
      ;(target as { licenseFilePackaged: boolean }).licenseFilePackaged = previous
    }
  })
})
