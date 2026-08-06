import type { PromptApplyMode, PromptSurface } from '../../shared/ipc-contract.js'

export interface EditorOutputGuardInput {
  output: string
  documentText: string
  selection: string
  surface: PromptSurface
  applyMode: PromptApplyMode
}

export interface EditorOutputGuardResult {
  ok: boolean
  message?: string
}

const WRAPPER = /^(?:当然|好的|以下是|这里是|改写(?:如下|后)|续写(?:如下)?|```)/i
const INTERNAL = /四要素|覆盖证据|proofCriteria|coverage\s*(?:basis|evidence)|内部策划字段/i

export function validateEditorOutput(input: EditorOutputGuardInput): EditorOutputGuardResult {
  const output = input.output.trim()
  if (!output) return { ok: false, message: '模型没有返回可用文本' }
  if (WRAPPER.test(output) || output.includes('```')) {
    return { ok: false, message: '模型返回了包装性说明，而不是目标片段' }
  }
  if (input.surface === 'synopsis' && INTERNAL.test(output) && !INTERNAL.test(input.documentText)) {
    return { ok: false, message: '输出引入了内部策划字段' }
  }
  if (input.applyMode === 'replace-selection' && output === input.selection.trim()) {
    return { ok: false, message: '输出与原选区完全相同' }
  }
  if (
    input.applyMode === 'insert-after-selection'
    && input.selection.trim().length > 0
    && output.replace(/\s+/g, '').startsWith(input.selection.trim().replace(/\s+/g, ''))
  ) {
    return { ok: false, message: '补写结果重复了所选锚点' }
  }
  return { ok: true }
}
