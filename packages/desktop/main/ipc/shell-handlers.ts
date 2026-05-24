import { ipcMain, shell } from 'electron'
import type { IpcRequest } from '../../shared/ipc-contract'

/**
 * Schemes we permit through shell.openExternal. ReactMarkdown in chat bubbles
 * is the primary caller (Message.tsx's <a> override), so we restrict to the
 * three schemes a human-friendly chat link could plausibly use:
 *
 *   - http://, https:// → web pages
 *   - mailto:           → email composer
 *
 * Everything else (file:, javascript:, data:, etc.) is silently dropped with
 * a warning log so a hostile / malformed model response can't pivot to an
 * arbitrary OS-handler URL scheme.
 */
const ALLOWED_SCHEMES = ['http:', 'https:', 'mailto:'] as const

export function wireShellHandlers(): void {
  ipcMain.handle(
    'shell:open-external',
    async (_e, input: IpcRequest['shell:open-external']): Promise<void> => {
      const raw = input?.url
      if (typeof raw !== 'string' || raw.length === 0) {
        console.warn('[shell:open-external] dropped empty/non-string url')
        return
      }
      let parsed: URL
      try {
        parsed = new URL(raw)
      } catch {
        console.warn('[shell:open-external] dropped unparseable url:', raw)
        return
      }
      if (!ALLOWED_SCHEMES.includes(parsed.protocol as (typeof ALLOWED_SCHEMES)[number])) {
        console.warn(
          '[shell:open-external] dropped disallowed scheme:',
          parsed.protocol,
          raw,
        )
        return
      }
      try {
        await shell.openExternal(raw)
      } catch (err) {
        console.warn('[shell:open-external] openExternal failed:', err)
      }
    },
  )
}
