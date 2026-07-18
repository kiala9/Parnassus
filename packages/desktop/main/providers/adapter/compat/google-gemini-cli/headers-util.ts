// Ported from @mariozechner/pi-ai@0.70.6 dist/utils/headers.js (MIT per package metadata; tarball shasum 600d04c6bbbe296c6374d46a7c22cd9baacbf4a4; no LICENSE file packaged)

export function headersToRecord(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of headers.entries()) {
    result[key] = value
  }
  return result
}
