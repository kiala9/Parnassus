/**
 * Ship 4 math plugins ship no TypeScript declarations and no @types packages
 * exist (verified 2026-08-07). Declare them via react-markdown's own plugin
 * slot types — react-markdown IS a direct dependency, so this resolves under
 * pnpm's strict node_modules without touching 'unified'.
 */
declare module 'remark-math' {
  import type { Options } from 'react-markdown'
  const remarkMath: NonNullable<Options['remarkPlugins']>[number]
  export default remarkMath
}

declare module 'rehype-katex' {
  import type { Options } from 'react-markdown'
  const rehypeKatex: NonNullable<Options['rehypePlugins']>[number]
  export default rehypeKatex
}
