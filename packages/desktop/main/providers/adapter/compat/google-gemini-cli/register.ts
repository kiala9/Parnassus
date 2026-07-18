// Ported from @mariozechner/pi-ai@0.70.6 dist/providers/google-gemini-cli.js (MIT per package metadata; tarball shasum 600d04c6bbbe296c6374d46a7c22cd9baacbf4a4; no LICENSE file packaged)

import { getApiProvider, registerApiProvider } from '@earendil-works/pi-ai'
import { streamGoogleGeminiCli, streamSimpleGoogleGeminiCli } from './google-gemini-cli.js'

const SOURCE_ID = 'muses-compat-google-gemini-cli'

/** Exactly-once registration into the pinned pi-ai api registry (no second registry). */
export function registerGoogleGeminiCliTransport(): void {
  if (getApiProvider('google-gemini-cli')) return
  registerApiProvider(
    {
      api: 'google-gemini-cli',
      stream: streamGoogleGeminiCli,
      streamSimple: streamSimpleGoogleGeminiCli,
    },
    SOURCE_ID,
  )
}
