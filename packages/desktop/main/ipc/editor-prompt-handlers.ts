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
import { ArchitectOpeningContractSchema } from '@muses/writing-contracts'
import { compileSynopsisWorkset } from '@muses/writing-agents'
import {
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
} from '@muses/writing-formats'
import { bookManager } from '../book/book-manager'
import { SynopsisStore } from '../book/synopsis-store'
import { bookBibleDraftStore } from '../sessions/bookbible-draft-store'
import {
  isFoundationV2Content,
  parseEditableFoundationContent,
} from '../../shared/bookbible-draft-content.js'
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
import { validateEditorOutput } from './editor-output-guard.js'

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
  const prompt = input.promptId ? await getPromptStore().get(input.promptId) : null
  if (input.promptId && !prompt) throw new Error(`editor-prompt: prompt not found: ${input.promptId}`)
  const surface = input.target === 'synopsis' ? 'synopsis' : 'chapter'
  if (prompt?.surface && prompt.surface !== surface) {
    throw new Error(`editor-prompt: prompt ${prompt.id} belongs to ${prompt.surface}, not ${surface}`)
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
    assertSynopsisBinding(current.summary.path, input)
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
  let runtimeState: AssembleRuntime = {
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
  if (input.target === 'synopsis') {
    runtimeState = compilePublicSynopsisRuntime(current.summary.path, current.summary.bookTitle, input)
  }
  const bookRoot = current.summary.path
  return assembleEditorPrompt({ ...input, ...source, surface }, {
    loadPrompt: () => ({
      body: prompt?.body ?? [
        '按作者指令处理选中片段。只输出目标片段。',
        '选区：{选区}',
        '前文：{前文}',
        '后文：{后文}',
        '指令：{指令}',
      ].join('\n'),
    }),
    runtimeState,
    readChapterText: (chapter) => readChapterText(bookRoot, chapter),
  })
}

function assertSynopsisBinding(
  bookRoot: string,
  input: Extract<IpcRequest['editor-prompt:assemble'], { target: 'synopsis' }>,
): void {
  const draft = bookBibleDraftStore.read(bookRoot, input.draftIndex)
  if (!draft) throw new Error(`StaleBinding: draft ${input.draftIndex} no longer exists`)
  const activeRevision = draft.activeRevision ?? 1
  const synopsisVersion = new SynopsisStore(bookRoot).read('pre-bible').state.activeVersion
  if (activeRevision !== input.draftRevision || synopsisVersion !== input.synopsisVersion) {
    throw new Error(
      `StaleBinding: expected draft r${input.draftRevision}/synopsis v${input.synopsisVersion}, found r${activeRevision}/v${synopsisVersion}`,
    )
  }
}

function compilePublicSynopsisRuntime(
  bookRoot: string,
  bookTitle: string,
  input: Extract<IpcRequest['editor-prompt:assemble'], { target: 'synopsis' }>,
): AssembleRuntime {
  const draft = bookBibleDraftStore.read(bookRoot, input.draftIndex)
  if (!draft) throw new Error(`StaleBinding: draft ${input.draftIndex} no longer exists`)
  const revision = draft.revisions?.find((item) => item.version === input.draftRevision)
  const content = parseEditableFoundationContent(revision?.content ?? draft.architectOutput)
  if (!isFoundationV2Content(content)) {
    throw new Error('editor-prompt: synopsis editing requires a Foundation V2 revision')
  }
  const storyFrame = parseStoryFrameDocumentV2(content.story_frame).document
  if ('incomplete' in storyFrame) throw new Error('editor-prompt: Story Frame is incomplete')
  const openingVolume = parseVolumeMapDocument(content.volume_map).document.volumes[0]
  if (!openingVolume) throw new Error('editor-prompt: opening volume is missing')
  const openingContract = content.opening_contract
    ? ArchitectOpeningContractSchema.parse(content.opening_contract)
    : undefined
  const workset = compileSynopsisWorkset({
    bookTitle,
    currentSynopsis: input.documentText,
    ...(input.instruction?.trim() ? { instruction: input.instruction.trim() } : {}),
    storyFrameDocument: storyFrame,
    ...(openingContract ? { openingContract } : {}),
    openingVolume,
    codexEntries: content.codex_entries,
    pendingHooks: parseHookDocument(content.pending_hooks).document,
    revisionRefs: {
      book: `book:${input.bookId}`,
      draft: `draft:${input.draftIndex}:revision:${input.draftRevision}`,
      synopsis: `synopsis:${input.bookId}:version:${input.synopsisVersion}`,
    },
  })
  const textFor = (kinds: string[]): string => workset.items
    .filter((item) => item.visibility === 'public' && kinds.includes(item.kind))
    .map((item) => `${item.label}：${item.text}`)
    .join('\n')
  return {
    bookBible: {
      storyFrame: textFor(['story-frame', 'opening-promise']),
      volumeMap: textFor(['opening-volume']),
    },
    publicCharacters: textFor(['codex']),
    publicHooks: textFor(['pending-hook']),
    worldRules: textFor(['codex']),
  }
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
      const prompt = input.promptId ? await getPromptStore().get(input.promptId) : null
      const { streamId } = startEditorStream(input, {
        assemble: (i) => assembleForBook(i),
        resolveRoute: deps.resolveRoute,
        runtime,
        broadcast,
        genStreamId: () => genId('estream'),
        activeStreams: activeEditorStreams,
        ...(input.target === 'synopsis'
          ? { validateBinding: () => {
              const current = bookManager.getCurrent()
              if (!current || current.summary.bookId !== input.bookId) {
                throw new Error('StaleBinding: active book changed')
              }
              assertSynopsisBinding(current.summary.path, input)
            } }
          : {}),
        validateOutput: (output) => validateEditorOutput({
          output,
          documentText: input.target === 'synopsis' ? input.documentText : '',
          selection: input.selection,
          surface: input.target === 'synopsis' ? 'synopsis' : 'chapter',
          applyMode: prompt?.applyMode ?? 'replace-selection',
        }),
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
