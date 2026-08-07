import { isValidElement, memo, useState, type MouseEvent, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import { escapeCurrencyDollars, repairStreamingMarkdown } from './streaming-markdown'

// Preprocess LLM-flavored chat markdown:
//  - Lines starting with 「 (Chinese typographic quote, not standard markdown >) → blockquote
//  - Section headings the planner emits as **方向X**: ... / **修订版**: ... → h3
// Everything else flows through react-markdown + remark-gfm unchanged.
function preprocessMarkdown(content: string): string {
  return content
    .split('\n')
    .map((line) => {
      if (line.startsWith('「')) return `> ${line}`
      if (/^\*\*(方向|修订版)/.test(line)) {
        return '### ' + line.replace(/\*\*/g, '')
      }
      return line
    })
    .join('\n')
}

// ReactMarkdown renders bare <a href=...>. Without an override, click =
// BrowserWindow navigates away from the React app (main has no will-navigate
// / setWindowOpenHandler guard installed). Route every link through
// window.muses.shell.openExternal — main scheme-allowlists http(s)/mailto and
// drops everything else, so model-supplied links can't pivot to file:/javascript:.
function handleMarkdownLinkClick(
  e: MouseEvent<HTMLAnchorElement>,
  href: string | undefined,
): void {
  e.preventDefault()
  e.stopPropagation()
  if (!href) return
  void window.muses?.shell.openExternal(href)
}

/** Small external-link affordance appended to http(s) links (per Ship 4 mock). */
function ExternalLinkGlyph() {
  return (
    <svg
      className="ext"
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  )
}

/** Recursively collect the text of a rendered code block for line counting. */
function extractText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (isValidElement(node)) {
    return extractText((node.props as { children?: ReactNode }).children)
  }
  return ''
}

const CODE_FOLD_THRESHOLD = 16

/**
 * Ship 4: fenced code blocks longer than 16 lines fold behind a
 * 「展开全部 N 行」 pill (CSS max-height + bottom fade mask), keeping long
 * quotes from flooding the transcript.
 */
function PreBlock({ node: _node, children, ...rest }: ExtraProps & JSX.IntrinsicElements['pre']) {
  const [folded, setFolded] = useState(true)
  const text = extractText(children).replace(/\n+$/, '')
  const lines = text === '' ? 0 : text.split('\n').length
  if (lines <= CODE_FOLD_THRESHOLD) {
    return <pre {...rest}>{children}</pre>
  }
  return (
    <div className="codeblock" data-folded={folded}>
      <pre {...rest}>{children}</pre>
      <button type="button" className="codefold" onClick={() => setFolded((v) => !v)}>
        {folded ? `展开全部 ${lines} 行 ▾` : '收起 ▴'}
      </button>
    </div>
  )
}

const markdownComponents: Components = {
  a({ node: _node, href, children, ...rest }) {
    const external = typeof href === 'string' && /^https?:\/\//.test(href)
    return (
      <a
        {...rest}
        href={href}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => handleMarkdownLinkClick(e, href)}
      >
        {children}
        {external && <ExternalLinkGlyph />}
      </a>
    )
  },
  // Horizontal-scroll wrapper + fixed layout keep tables stable while
  // streaming (columns don't reflow on every delta).
  table({ node: _node, children, ...rest }) {
    return (
      <div className="msg-table-wrap">
        <table {...rest}>{children}</table>
      </div>
    )
  },
  pre: PreBlock,
}

export interface MsgContentProps {
  content: string
  /**
   * Ship 4: set only for the PENDING message's last text segment — repairs
   * unclosed inline constructs (`**`, fences, `` ` ``, `$…$`) on the fly so
   * the streaming tail renders as the construct it is becoming. Render-only;
   * persisted data is never mutated.
   */
  streamingTail?: boolean
}

function MsgContentInner({ content, streamingTail = false }: MsgContentProps) {
  let processed = streamingTail ? repairStreamingMarkdown(content) : content
  // Currency guard runs for every message: math parsing is always on, and a
  // price like $12.5 must never render as KaTeX.
  processed = escapeCurrencyDollars(processed)
  return (
    <div className="msg-content">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={markdownComponents}
      >
        {preprocessMarkdown(processed)}
      </ReactMarkdown>
    </div>
  )
}

// Per-segment memo: a streaming delta only changes the tail segment's
// `content` prop, so earlier segments skip the markdown re-parse entirely.
export const MsgContent = memo(MsgContentInner)
