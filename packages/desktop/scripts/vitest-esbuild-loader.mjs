export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'esbuild') {
    return {
      url: new URL('./fake-esbuild.mjs', import.meta.url).href,
      shortCircuit: true,
    }
  }

  return nextResolve(specifier, context)
}
