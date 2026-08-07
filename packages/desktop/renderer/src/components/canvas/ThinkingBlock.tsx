import { useEffect, useRef, useState } from 'react'
import { IconChevronDown, IconChevronRight } from '../icons'

export interface ThinkingBlockProps {
  text: string
  /** Ship 2: derived segment title; falls back to the streaming/done label. */
  title?: string
  defaultExpanded: boolean
  streaming: boolean
}

export function ThinkingBlock({ text, title, defaultExpanded, streaming }: ThinkingBlockProps) {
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
  const label = title ?? (streaming ? '思考中' : '已推理')
  const dots = streaming ? '...' : ''

  return (
    <div className="thinking-block" data-expanded={expanded}>
      <button
        type="button"
        className="thinking-chip"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="thinking-chip-label">{label}{dots} {charLen} 字</span>
        <span className="thinking-chip-toggle" aria-hidden="true">
          {expanded ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
        </span>
      </button>
      {/* Always mount the body so CSS can transition the collapse via the
       * wrapper's grid-template-rows. Children clipping handled by CSS. */}
      <div className="thinking-body-wrap">
        <div className="thinking-body" ref={bodyRef}>
          {text}
        </div>
      </div>
    </div>
  )
}
