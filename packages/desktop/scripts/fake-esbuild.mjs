import ts from 'typescript'

export const version = '0.21.5'

export async function transform(code, options = {}) {
  return transformSync(code, options)
}

export function transformSync(code, options = {}) {
  const loader = options.loader ?? 'js'
  const shouldTranspile =
    loader === 'ts' || loader === 'tsx' || loader === 'jsx'

  if (!shouldTranspile) {
    return { code, map: '', warnings: [] }
  }

  const result = ts.transpileModule(code, {
    fileName: options.sourcefile,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
      sourceMap: Boolean(options.sourcemap),
    },
  })

  return {
    code: result.outputText,
    map: result.sourceMapText ?? '',
    warnings: [],
  }
}

export async function formatMessages(messages) {
  return messages.map((message) => message.text ?? String(message))
}

export async function build() {
  return { outputFiles: [], warnings: [] }
}

export async function context() {
  return {
    rebuild: async () => ({ outputFiles: [], warnings: [] }),
    dispose: async () => {},
    cancel: async () => {},
  }
}

export default {
  version,
  transform,
  transformSync,
  formatMessages,
  build,
  context,
}
