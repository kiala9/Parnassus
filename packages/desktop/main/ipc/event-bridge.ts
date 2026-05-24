import { BrowserWindow } from 'electron'
import { PipelineHost } from '../pipeline-host'

export function wireEventBridge(): void {
  const host = PipelineHost.get()
  host.bus.onAny((event) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send('event:muses', event)
    }
  })
}
