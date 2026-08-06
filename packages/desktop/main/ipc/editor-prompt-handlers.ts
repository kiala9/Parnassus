import { ipcMain, BrowserWindow } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildNarrativeReadModel,
  genId,
  isCodexRevealed,
  renderCodexBookRules,
  resolveChars,
  resolveHooks,
  resolveSummaries,
  type AgentRuntime,
} from '@muses/writing-core'
import { bookManager } from '../book/book-manager'
import { getPromptStore } from './prompts-handlers'
import {
  assembleEditorPrompt,
  type AssembleRuntime,
  type AssembleSummary,
} from '../prompts/assembler'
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
  const source = (() => {
    if (input.target !== 'synopsis') {
      return { chapter: input.chapter }
    }
    const range = input.range
    if (
      !range
      || !Number.isInteger(range.from)
      || !Number.isInteger(range.to)
      || range.from < 0
      || range.to <= range.from
      || range.to > input.documentText.length
      || input.documentText.slice(range.from, range.to) !== input.selection
    ) {
      throw new Error('editor-prompt: synopsis selection no longer matches the working document')
    }
    return { documentText: input.documentText }
  })()
  // Project RuntimeState through the Codex read model HERE rather than handing
  // the assembler raw state: characters, hooks and world rules are narrative
  // truth and must come from Codex. The assembler stays pure — it receives
  // already-projected values and never imports Codex/core itself.
  const state = current.pipeline.runtimeState()
  const readModel = buildNarrativeReadModel({
    state,
    codexEntries: current.codexStore.list(),
  })
  const revealedCodex = current.codexStore
    .list()
    .filter(
      (entry) =>
        entry.status !== 'archived' && isCodexRevealed(entry, state.worldClock.currentChapter),
    )
  const runtimeState: AssembleRuntime = {
    characters: resolveChars(readModel, state),
    hooks: resolveHooks(readModel, state),
    // Summaries are not Codex-backed (outline/runtime path), but go through the
    // read-model accessor rather than a raw state read.
    summaries: resolveSummaries(readModel, state) as unknown as AssembleSummary[],
    // Author-authored documents only.
    bookBible: {
      storyFrame: state.bookBible?.storyFrame ?? '',
      volumeMap: state.bookBible?.volumeMap ?? '',
    },
    worldRules: renderCodexBookRules(revealedCodex),
  }
  const bookRoot = current.summary.path
  return assembleEditorPrompt({ ...input, ...source }, {
    loadPrompt: () => ({ body: prompt.body }),
    runtimeState,
    readChapterText: (chapter) => readChapterText(bookRoot, chapter),
  })
}

export interface EditorPromptHandlerDeps {
  buildRuntime?: () => AgentRuntime
  resolveRoute?: (modelOverride?: string) => EditorRoute | Promise<EditorRoute>
}

function broadcast<K extends keyof RendererEvents>(
  channel: K,
  payload: RendererEvents[K],
): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel as string, payload)
  }
}

export function wireEditorPromptHandlers(deps: EditorPromptHandlerDeps = {}): void {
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
      if (!deps.buildRuntime || !deps.resolveRoute) {
        throw new Error('editor-prompt:run: handler dependencies not configured')
      }
      const runtime = deps.buildRuntime()
      const { streamId } = startEditorStream(input, {
        assemble: (i) => assembleForBook(i),
        resolveRoute: deps.resolveRoute,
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
