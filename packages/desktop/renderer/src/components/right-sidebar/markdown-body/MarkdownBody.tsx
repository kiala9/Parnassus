import { useMemo, type ReactNode } from 'react'
import { parseMd, renderInline, type MdToken } from './parse-md'

export interface MarkdownBodyProps {
  relPath: string
  content: string
  truncated: boolean
}

const JSONL_MAX_LINES = 1000

type LineKind = MdToken['kind'] | 'raw' | 'jsonl' | 'json'

function MdLine({
  num,
  kind,
  children,
}: {
  num: number
  kind: LineKind
  children: ReactNode
}) {
  return (
    <div className={`md-line md-line-${kind}`} data-line={num}>
      <span className="md-gutter">{num}</span>
      <div className="md-content">{children}</div>
    </div>
  )
}

function MdView({ content }: { content: string }) {
  const tokens = useMemo(() => parseMd(content), [content])
  let num = 0
  return (
    <div className="md-view">
      {tokens.map((t, i) => {
        num++
        if (t.kind === 'h1')
          return (
            <MdLine key={i} num={num} kind="h1">
              {renderInline(t.text)}
            </MdLine>
          )
        if (t.kind === 'h2')
          return (
            <MdLine key={i} num={num} kind="h2">
              {renderInline(t.text)}
            </MdLine>
          )
        if (t.kind === 'quote')
          return (
            <MdLine key={i} num={num} kind="quote">
              {renderInline(t.text)}
            </MdLine>
          )
        if (t.kind === 'blank')
          return (
            <MdLine key={i} num={num} kind="blank">
              {' '}
            </MdLine>
          )
        return (
          <MdLine key={i} num={num} kind="p">
            {renderInline(t.text)}
          </MdLine>
        )
      })}
    </div>
  )
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

function JsonView({ content }: { content: string }) {
  const pretty = useMemo(() => prettyJson(content), [content])
  const lines = pretty.split('\n')
  return (
    <div className="md-view md-view-json">
      {lines.map((line, i) => (
        <MdLine key={i} num={i + 1} kind="json">
          <pre className="md-json-line">{line}</pre>
        </MdLine>
      ))}
    </div>
  )
}

function JsonlView({ content }: { content: string }) {
  const lines = useMemo(
    () => content.split('\n').slice(0, JSONL_MAX_LINES),
    [content],
  )
  return (
    <div className="md-view md-view-jsonl">
      {lines.map((line, i) => (
        <MdLine key={i} num={i + 1} kind="jsonl">
          <pre className="md-json-line">{line}</pre>
        </MdLine>
      ))}
    </div>
  )
}

function RawView({ content }: { content: string }) {
  return (
    <div className="md-view md-view-raw">
      <pre>{content}</pre>
    </div>
  )
}

function pickRenderer(relPath: string, content: string): ReactNode {
  if (!content) return <div className="md-empty">(文件已删除)</div>
  const lower = relPath.toLowerCase()
  if (lower.endsWith('.md')) return <MdView content={content} />
  if (lower.endsWith('.json')) return <JsonView content={content} />
  if (lower.endsWith('.jsonl')) return <JsonlView content={content} />
  return <RawView content={content} />
}

export function MarkdownBody({ relPath, content, truncated }: MarkdownBodyProps) {
  return (
    <div className="md-body">
      {truncated && (
        <div className="md-truncated-banner" role="status">
          文件超过 2MB，仅显示前 2MB
        </div>
      )}
      {pickRenderer(relPath, content)}
    </div>
  )
}
