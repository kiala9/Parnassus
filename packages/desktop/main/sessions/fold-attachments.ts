import type { EditorAttach } from '../../shared/session'

/**
 * Fold editor attachments into the LLM-facing user message content as a
 * reference block appended after the user's own text. The STORED user message
 * stays clean (just the typed text); only the content sent to the model carries
 * the attachment context, so the transcript isn't polluted with the dump.
 *
 * Empty / missing attachments → the original text unchanged.
 */
export function foldEditorAttachments(
  text: string,
  attachments: readonly EditorAttach[] | undefined,
): string {
  if (!attachments || attachments.length === 0) return text
  const blocks = attachments
    .filter((a) => a.kind === 'editor')
    .map((a) => {
      const head = `【来自编辑器 · 第${a.chapter}章选段${
        a.promptLabel ? ` · ${a.promptLabel}` : ''
      }】`
      const parts = [head, '选中内容：', a.selection]
      if (a.context && a.context.trim().length > 0) {
        parts.push('相关上下文：', a.context)
      }
      return parts.join('\n')
    })
  if (blocks.length === 0) return text
  return `${text}\n\n${blocks.join('\n\n')}`
}
