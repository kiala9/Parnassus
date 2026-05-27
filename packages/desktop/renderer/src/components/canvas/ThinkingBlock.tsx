import { useEffect, useRef, useState } from 'react'

export interface ThinkingBlockProps {
  text: string
  defaultExpanded: boolean
  streaming: boolean
}

export function ThinkingBlock({ text, defaultExpanded, streaming }: ThinkingBlockProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const bodyRef = useRef<HTMLDivElement>(null)

  // Auto-scroll to bottom while streaming with body expanded
  useEffect(() => {
    if (streaming && expanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [text, streaming, expanded])

  // Auto-collapse when streaming transitions to done
  const prevStreamingRef = useRef(streaming)
  useEffect(() => {
    if (prevStreamingRef.current && !streaming) {
      setExpanded(false)
    }
    prevStreamingRef.current = streaming
  }, [streaming])

  const charLen = text.length
  const label = streaming ? '思考中' : '已推理'
  const dots = streaming ? '...' : ''

  return (
    <div className="thinking-block" data-expanded={expanded}>
      <button
        type="button"
        className="thinking-chip"
        onClick={() => setExpanded((v) => !v)}
      >
        🧠 {label}{dots} {charLen} 字
        <span className="thinking-chip-toggle">{expanded ? '📕 收起' : '📜 展开'}</span>
      </button>
      {expanded && (
        <div className="thinking-body" ref={bodyRef}>
          {text}
        </div>
      )}
    </div>
  )
}
