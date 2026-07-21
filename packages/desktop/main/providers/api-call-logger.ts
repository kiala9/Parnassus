import { BrowserWindow } from 'electron'
import type { ApiCallLogHandler } from '@muses/writing-core'
import type { LogLine } from '../../shared/ipc-contract'

function broadcastLog(line: LogLine): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed()) continue
    w.webContents.send('event:log', line)
  }
}

/** Broadcasts a single-line `event:log` entry per LLM API call,
 * surfacing the exact upstream model + baseURL + reasoning flag to the
 * renderer 日志 view. Used by both the pipeline runtime (real chats) and the
 * provider-test runtime (connection probes), so users can verify which model
 * actually hit the wire — independent of what the dropdown showed. */
export const broadcastApiCallLog: ApiCallLogHandler = (info) => {
  const max = info.maxTokens !== undefined ? `, max=${info.maxTokens}` : ''
  // reasoning column: show effort if a real one was sent (e.g. "high"),
  // otherwise show the model's static reasoning-capable flag (true/false).
  const reasoningCol =
    info.reasoningEffort !== undefined
      ? `effort=${info.reasoningEffort}`
      : `reasoning=${info.reasoning}`
  const wireTemp =
    info.wireTemperature === null ? 'omitted' : String(info.wireTemperature)
  const text = `→ ${info.provider}/${info.modelSlug} @ ${info.baseURL} (api=${info.api}, ${reasoningCol}, temp=${info.temperature}/wire=${wireTemp}${max})`
  const time = new Date().toISOString().slice(11, 19)
  broadcastLog({
    kind: 'text',
    time,
    level: 'info',
    text,
    src: `${info.agent}/${info.stage}`,
  })
}
