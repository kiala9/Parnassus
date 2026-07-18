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
    ).toThrow(/ProvenanceMissingOnDisk/)
  })
})
