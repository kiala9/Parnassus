import { ipcMain, BrowserWindow } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { genId } from '@muses/writing-core'
import { bookManager } from '../book/book-manager'
import { providerStore } from '../providers/provider-store'
import { PipelineHost } from '../pipeline-host'
import { getPromptStore } from './prompts-handlers'
import { assembleEditorPrompt, type AssembleRuntime } from '../prompts/assembler'
import {
  startEditorStream,
  stopEditorStream,
  type EditorRoute,
} from './editor-stream-runner'
import type {
  IpcRequest,
  IpcResponse,
  RendererEvents,
} from '../../shared/ipc-contract'

/** Single-flight registry: only one in-place editor rewrite at a time (D8). */
const activeEditorStreams = new Map<string, AbortController>()

/** Read a chapter's text.md by number. Path is built from the integer chapter
 * (no user-controlled path segment), so no traversal risk; '' on any error. */
function readChapterText(bookRoot: string, chapter: number): string {
  const padded = String(chapter).padStart(4, '0')
  try {
    return readFileSync(
      join(bookRoot, '.swarm', 'chapters', padded, 'text.md'),
      'utf-8',
    )
  } catch {
    return ''
  }
}

/** Shared assemble path for both editor-prompt:assemble and :run. */
async function assembleForBook(
  input: IpcRequest['editor-prompt:assemble'],
): Promise<IpcResponse['editor-prompt:assemble']> {
  const current = bookManager.getCurrent()
  if (!current || current.summary.bookId !== input.bookId) {
    throw new Error(`editor-prompt: no active book matching ${input.bookId}`)
  }
  const prompt = await getPromptStore().get(input.promptId)
  if (!prompt) {
    throw new Error(`editor-prompt: prompt not found: ${input.promptId}`)
  }
  // RuntimeState is structurally a superset of AssembleRuntime; the assembler
  // only reads name/role/state + bookBible prose, all defensive.
  const runtimeState =
    current.pipeline.runtimeState() as unknown as AssembleRuntime
  const bookRoot = current.summary.path
  return assembleEditorPrompt(input, {
    loadPrompt: () => ({ body: prompt.body }),
    runtimeState,
    readChapterText: (chapter) => readChapterText(bookRoot, chapter),
  })
}

/** Resolve the model route for a run, honoring 'providerId::modelSlug'. */
function resolveEditorRoute(modelOverride?: string): EditorRoute {
  if (modelOverride) {
    const sep = modelOverride.indexOf('::')
    if (sep > 0 && sep + 2 < modelOverride.length) {
      const providerId = modelOverride.slice(0, sep)
      const modelSlug = modelOverride.slice(sep + 2)
      const p = providerStore.list().find((x) => x.id === providerId)
      if (p) {
        return {
          matched: false,
          provider: p.id,
          model: modelSlug,
          temperature: p.temperature,
          ...(p.maxTokens !== undefined ? { maxTokens: p.maxTokens } : {}),
        }
      }
    }
  }
  const def = providerStore.getDefaultLLM()
  if (!def) throw new Error('editor-prompt:run: no active provider configured')
  return {
    matched: false,
    provider: def.provider.id,
    model: def.model.slug,
    temperature: def.provider.temperature,
    ...(def.provider.maxTokens !== undefined
      ? { maxTokens: def.provider.maxTokens }
      : {}),
  }
}

function broadcast<K extends keyof RendererEvents>(
  channel: K,
  payload: RendererEvents[K],
): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel as string, payload)
  }
}

export function wireEditorPromptHandlers(): void {
  ipcMain.handle(
    'editor-prompt:assemble',
    async (
      _e,
      input: IpcRequest['editor-prompt:assemble'],
    ): Promise<IpcResponse['editor-prompt:assemble']> => assembleForBook(input),
  )

  ipcMain.handle(
    'editor-prompt:run',
    async (
      _e,
      input: IpcRequest['editor-prompt:run'],
    ): Promise<IpcResponse['editor-prompt:run']> => {
      const runtime = PipelineHost.get().buildAgentRuntime(PipelineHost.get().bus)
      const { streamId } = startEditorStream(input, {
        assemble: (i) => assembleForBook(i),
        resolveRoute: resolveEditorRoute,
        runtime,
        broadcast,
        genStreamId: () => genId('estream'),
        activeStreams: activeEditorStreams,
      })
      return { streamId }
    },
  )

  ipcMain.handle(
    'editor-prompt:stop',
    async (
      _e,
      input: IpcRequest['editor-prompt:stop'],
    ): Promise<IpcResponse['editor-prompt:stop']> => {
      stopEditorStream(input.streamId, activeEditorStreams)
    },
  )
}
