import { useEffect, useRef } from 'react'

export interface SelectionRect {
  top: number
  left: number
  width: number
  height: number
}

export interface CodeEditorApi {
  getSelection(): { from: number; to: number; text: string } | null
  replaceSelection(text: string): void
  replaceRange(from: number, to: number, text: string): void
  wrapSelection(prefix: string, suffix: string): void
  focus(): void
  getValue(): string
}

interface CodeEditorProps {
  value: string
  onChange: (next: string) => void
  readOnly?: boolean
  onReady?: (api: CodeEditorApi) => void
  onSelectionChange?: (sel: { from: number; to: number; text: string; rect: SelectionRect } | null) => void
  onSave?: () => void
}

export function CodeEditor({
  value,
  onChange,
  readOnly = false,
  onReady,
  onSelectionChange,
  onSave,
}: CodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  // Calculate coordinates of the selected text in the textarea
  const calculateSelectionRect = (): SelectionRect | null => {
    const textarea = textareaRef.current
    if (!textarea) return null
    const { selectionStart, selectionEnd } = textarea
    if (selectionStart === selectionEnd) return null

    const doc = textarea.ownerDocument || document
    const mirror = doc.createElement('div')
    const style = window.getComputedStyle(textarea)

    const properties = [
      'direction', 'boxSizing', 'width', 'height', 'overflowX', 'overflowY',
      'borderWidth', 'borderStyle', 'borderColor',
      'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant',
      'textTransform', 'wordSpacing', 'letterSpacing', 'lineHeight',
      'textIndent', 'whiteSpace', 'wordBreak', 'wordWrap'
    ]

    properties.forEach((prop) => {
      (mirror.style as any)[prop] = (style as any)[prop]
    })

    mirror.style.position = 'absolute'
    mirror.style.visibility = 'hidden'
    mirror.style.whiteSpace = 'pre-wrap'
    mirror.style.wordWrap = 'break-word'
    mirror.style.top = '0px'
    mirror.style.left = '-9999px'

    const textBefore = textarea.value.slice(0, selectionStart)
    const textSelected = textarea.value.slice(selectionStart, selectionEnd)

    mirror.textContent = textBefore
    const span = doc.createElement('span')
    span.textContent = textSelected
    mirror.appendChild(span)

    doc.body.appendChild(mirror)

    const textareaRect = textarea.getBoundingClientRect()
    const mirrorRect = mirror.getBoundingClientRect()
    const spanRect = span.getBoundingClientRect()

    const localSpanTop = spanRect.top - mirrorRect.top
    const localSpanLeft = spanRect.left - mirrorRect.left

    const top = textareaRect.top + localSpanTop - textarea.scrollTop
    const left = textareaRect.left + localSpanLeft - textarea.scrollLeft
    const width = spanRect.width
    const height = spanRect.height

    doc.body.removeChild(mirror)

    return { top, left, width, height }
  }

  const handleSelection = () => {
    if (!onSelectionChange) return
    const textarea = textareaRef.current
    if (!textarea) {
      onSelectionChange(null)
      return
    }

    const { selectionStart, selectionEnd } = textarea
    if (selectionStart === selectionEnd) {
      onSelectionChange(null)
      return
    }

    const text = textarea.value.slice(selectionStart, selectionEnd)
    const rect = calculateSelectionRect()
    if (rect) {
      onSelectionChange({
        from: selectionStart,
        to: selectionEnd,
        text,
        rect,
      })
    } else {
      onSelectionChange(null)
    }
  }

  // Construct API methods to expose
  const getApi = (): CodeEditorApi => {
    return {
      getSelection() {
        const textarea = textareaRef.current
        if (!textarea) return null
        const { selectionStart, selectionEnd } = textarea
        if (selectionStart === selectionEnd) return null
        return {
          from: selectionStart,
          to: selectionEnd,
          text: textarea.value.slice(selectionStart, selectionEnd),
        }
      },
      replaceSelection(text: string) {
        const textarea = textareaRef.current
        if (!textarea) return
        const from = textarea.selectionStart
        const to = textarea.selectionEnd
        this.replaceRange(from, to, text)
      },
      replaceRange(from: number, to: number, text: string) {
        const textarea = textareaRef.current
        if (!textarea) return
        const val = textarea.value
        const nextVal = val.slice(0, from) + text + val.slice(to)
        textarea.value = nextVal
        onChange(nextVal)
        
        // Restore focus and selection
        textarea.focus()
        textarea.selectionStart = from
        textarea.selectionEnd = from + text.length
        
        // Trigger selection change update
        setTimeout(handleSelection, 0)
      },
      wrapSelection(prefix: string, suffix: string) {
        const textarea = textareaRef.current
        if (!textarea) return
        const from = textarea.selectionStart
        const to = textarea.selectionEnd
        const text = textarea.value.slice(from, to)
        const wrapped = prefix + text + suffix
        this.replaceRange(from, to, wrapped)

        // Reset caret position inside wraps
        textarea.focus()
        textarea.selectionStart = from + prefix.length
        textarea.selectionEnd = from + prefix.length + text.length
        
        setTimeout(handleSelection, 0)
      },
      focus() {
        textareaRef.current?.focus()
      },
      getValue() {
        return textareaRef.current?.value ?? ''
      },
    }
  }

  useEffect(() => {
    if (onReady) {
      onReady(getApi())
    }
  }, [onReady])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault()
      if (onSave) {
        onSave()
      }
    }
  }

  return (
    <div className="code-editor-container" style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
      <textarea
        ref={textareaRef}
        className="code-editor-textarea"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onSelect={handleSelection}
        onKeyUp={handleSelection}
        onMouseUp={handleSelection}
        onScroll={handleSelection}
        onKeyDown={handleKeyDown}
        readOnly={readOnly}
        style={{
          width: '100%',
          height: '100%',
          flex: 1,
          resize: 'none',
          border: 'none',
          outline: 'none',
          background: 'transparent',
          color: 'var(--text-1)',
          fontFamily: 'var(--font-sans)',
          fontSize: '15px',
          lineHeight: '1.6',
          padding: '16px',
          overflowY: 'auto',
        }}
        placeholder="开始写作..."
      />
    </div>
  )
}
