// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AuditCard } from './AuditCard.js'
import { StageMark } from './StageMark.js'
import { ProseLines } from './ProseLines.js'
import type { AuditIssue } from '@muses/writing-contracts'

const issue: AuditIssue = { id: 'i', severity: 'block', dimension: 'OOC', description: '断剑来历冲突' }

describe('transcript presentational', () => {
  it('AuditCard shows a hazard pill + comment', () => {
    render(<AuditCard issue={issue} />)
    expect(screen.getByText('block')).toBeInTheDocument()
    expect(screen.getByText('断剑来历冲突')).toBeInTheDocument()
  })

  it('StageMark renders agent label + anchor id', () => {
    const { container } = render(<StageMark stage="writing" agent="writer" anchorId="stage-writing-0" />)
    expect(container.querySelector('#stage-writing-0')).toBeTruthy()
    expect(screen.getByText(/writer/)).toBeInTheDocument()
  })

  it('ProseLines renders bare lines with data-line and no bubble class', () => {
    const { container } = render(<ProseLines lines={['第一行', '第二行']} />)
    const rows = container.querySelectorAll('.tx-line')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.getAttribute('data-line')).toBe('1')
    expect(rows[0]!.querySelector('.tx-line-no')).toHaveTextContent('1')
    expect(container.querySelector('.rs-chat-bubble')).toBeNull()
  })

  it('ProseLines marks a flagged line', () => {
    const { container } = render(<ProseLines lines={['a', 'b']} flaggedLines={[2]} />)
    expect(container.querySelectorAll('.tx-line')[1]!.className).toContain('tx-line-flag')
  })

  it('ProseLines renders markdown line markers as formatted content', () => {
    const { container } = render(<ProseLines lines={['## 当前任务', '---', '- HO06', '**重点**推进']} />)
    expect(screen.getByText('当前任务')).toBeInTheDocument()
    expect(screen.queryByText('## 当前任务')).not.toBeInTheDocument()
    expect(container.querySelector('.tx-line-h2')).toBeInTheDocument()
    expect(container.querySelector('.tx-line-hr')).toBeInTheDocument()
    expect(screen.getByText('HO06')).toBeInTheDocument()
    expect(screen.getByText('重点').tagName).toBe('STRONG')
  })
})
