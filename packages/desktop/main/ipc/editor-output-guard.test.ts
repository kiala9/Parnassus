import { describe, expect, it } from 'vitest'
import { validateEditorOutput } from './editor-output-guard'

const base = {
  documentText: '陆昭追查旧案。',
  selection: '追查旧案',
  surface: 'synopsis' as const,
  applyMode: 'replace-selection' as const,
}

describe('validateEditorOutput', () => {
  it.each(['', '以下是改写后的内容：陆昭查案', '```陆昭查案```'])(
    'rejects empty or wrapped output: %s',
    (output) => expect(validateEditorOutput({ ...base, output }).ok).toBe(false),
  )
  it('rejects newly leaked internal fields and replacement no-change', () => {
    expect(validateEditorOutput({ ...base, output: '四要素覆盖证据如下' }).ok).toBe(false)
    expect(validateEditorOutput({ ...base, output: '追查旧案' }).ok).toBe(false)
  })
  it('rejects an insertion that repeats its anchor but accepts a clean continuation', () => {
    expect(validateEditorOutput({
      ...base, applyMode: 'insert-after-selection', output: '追查旧案，他发现新的证人。',
    }).ok).toBe(false)
    expect(validateEditorOutput({
      ...base, applyMode: 'insert-after-selection', output: '却发现证人早已失踪。',
    }).ok).toBe(true)
  })
})
