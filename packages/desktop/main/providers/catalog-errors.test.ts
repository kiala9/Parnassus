import { describe, expect, it } from 'vitest'
import { classifyCatalogError } from './catalog-errors'

describe('classifyCatalogError', () => {
  it('maps 401/403 to auth/permission when no quota wording', () => {
    expect(classifyCatalogError({ status: 401, body: 'Invalid API key' })).toBe('auth')
    expect(classifyCatalogError({ status: 403, body: 'forbidden' })).toBe('permission')
  })

  it('explicit quota wording wins over 429 and 403', () => {
    expect(classifyCatalogError({ status: 429, body: 'insufficient_quota' })).toBe('quota')
    expect(classifyCatalogError({ status: 403, body: 'quota_exceeded' })).toBe('quota')
    expect(classifyCatalogError({ status: 429, body: 'quota exceeded for org' })).toBe('quota')
    expect(classifyCatalogError({ status: 402, body: 'payment required' })).toBe('quota')
  })

  it('generic 429 without quota wording is rate-limit', () => {
    expect(classifyCatalogError({ status: 429, body: 'Too Many Requests' })).toBe('rate-limit')
  })

  it('maps network exceptions', () => {
    expect(classifyCatalogError({ networkError: new Error('ECONNREFUSED') })).toBe('network')
    expect(classifyCatalogError({ networkError: new TypeError('fetch failed') })).toBe('network')
    expect(classifyCatalogError({ networkError: new Error('aborted'), aborted: true })).toBe(
      'network',
    )
  })

  it('maps malformed body / unsupported', () => {
    expect(classifyCatalogError({ status: 200, protocolError: 'missing data array' })).toBe(
      'protocol',
    )
    expect(classifyCatalogError({ status: 501, body: 'not implemented' })).toBe('unsupported')
    expect(classifyCatalogError({ status: 404, body: 'no such route' })).toBe('unsupported')
  })

  it('defaults unknown 5xx to protocol', () => {
    expect(classifyCatalogError({ status: 500, body: 'boom' })).toBe('protocol')
  })
})
