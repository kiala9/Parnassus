import { ipcMain } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { bookManager } from '../book/book-manager'
import { getPromptStore } from './prompts-handlers'
import { assembleEditorPrompt, type AssembleRuntime } from '../prompts/assembler'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'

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

export function wireEditorPromptHandlers(): void {
  ipcMain.handle(
    'editor-prompt:assemble',
    async (
      _e,
      input: IpcRequest['editor-prompt:assemble'],
    ): Promise<IpcResponse['editor-prompt:assemble']> => {
      const current = bookManager.getCurrent()
      if (!current || current.summary.bookId !== input.bookId) {
        throw new Error(
          `editor-prompt:assemble: no active book matching ${input.bookId}`,
        )
      }
      const prompt = await getPromptStore().get(input.promptId)
      if (!prompt) {
        throw new Error(
          `editor-prompt:assemble: prompt not found: ${input.promptId}`,
        )
      }
      // RuntimeState is structurally a superset of AssembleRuntime; the
      // assembler only reads name/role/state + bookBible prose, all defensive.
      const runtimeState =
        current.pipeline.runtimeState() as unknown as AssembleRuntime
      const bookRoot = current.summary.path
      return assembleEditorPrompt(input, {
        loadPrompt: () => ({ body: prompt.body }),
        runtimeState,
        readChapterText: (chapter) => readChapterText(bookRoot, chapter),
      })
    },
  )
}
