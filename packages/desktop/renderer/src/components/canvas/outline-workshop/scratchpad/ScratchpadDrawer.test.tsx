// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { ScratchpadDrawer } from './ScratchpadDrawer.js'

afterEach(() => {
  cleanup()
})

describe('ScratchpadDrawer', () => {
  it('renders collapsed by default and exposes the toggle bar', () => {
    const { container, getByLabelText } = render(
      <ScratchpadDrawer notes="" onNotesChange={vi.fn()} />,
    )
    expect(container.querySelector('.ow-scratch.closed')).not.toBeNull()
    expect(container.querySelector('.ow-scratch.open')).toBeNull()
    expect(getByLabelText('展开 Scratchpad')).not.toBeNull()
  })

  it('toggles open when the bar is clicked', () => {
    const { container, getByLabelText } = render(
      <ScratchpadDrawer notes="" onNotesChange={vi.fn()} />,
    )
    fireEvent.click(getByLabelText('展开 Scratchpad'))
    expect(container.querySelector('.ow-scratch.open')).not.toBeNull()
    fireEvent.click(getByLabelText('收起 Scratchpad'))
    expect(container.querySelector('.ow-scratch.closed')).not.toBeNull()
  })

  it('clicking a tab opens the drawer and selects that tab', () => {
    const { container, getByRole } = render(
      <ScratchpadDrawer notes="" onNotesChange={vi.fn()} />,
    )
    // Start closed; clicking 笔记 should open + activate it.
    expect(container.querySelector('.ow-scratch.closed')).not.toBeNull()
    fireEvent.click(getByRole('tab', { name: '笔记' }))
    expect(container.querySelector('.ow-scratch.open')).not.toBeNull()
    expect(getByRole('tab', { name: '笔记' }).getAttribute('aria-selected')).toBe('true')
  })

  it('Notes tab textarea echoes onNotesChange on input', () => {
    const onNotesChange = vi.fn()
    const { getByLabelText, getByRole } = render(
      <ScratchpadDrawer notes="seed" onNotesChange={onNotesChange} />,
    )
    fireEvent.click(getByLabelText('展开 Scratchpad'))
    const textarea = getByRole('textbox') as HTMLTextAreaElement
    expect(textarea.value).toBe('seed')
    fireEvent.change(textarea, { target: { value: 'updated' } })
    expect(onNotesChange).toHaveBeenCalledWith('updated')
  })

  it('Codex tab renders the empty state or codex tab content', () => {
    const { getByLabelText, getByRole, container } = render(
      <ScratchpadDrawer notes="" onNotesChange={vi.fn()} />,
    )
    fireEvent.click(getByLabelText('展开 Scratchpad'))
    fireEvent.click(getByRole('tab', { name: 'Codex' }))
    expect(container.textContent).toContain('暂无 Codex 词条')
  })

  it('disables the textarea when loading', () => {
    const { getByLabelText, getByRole } = render(
      <ScratchpadDrawer notes="" onNotesChange={vi.fn()} loading={true} />,
    )
    fireEvent.click(getByLabelText('展开 Scratchpad'))
    const textarea = getByRole('textbox') as HTMLTextAreaElement
    expect(textarea.disabled).toBe(true)
    expect(textarea.placeholder).toBe('加载中...')
  })

  it('clicks on the tab strip do not toggle the bar', () => {
    const { container, getByRole } = render(
      <ScratchpadDrawer notes="" onNotesChange={vi.fn()} />,
    )
    // First open the drawer so the assertion has a meaningful state.
    fireEvent.click(getByRole('tab', { name: '笔记' }))
    expect(container.querySelector('.ow-scratch.open')).not.toBeNull()
    // Clicking another tab must NOT close the bar; only the toggle does.
    fireEvent.click(getByRole('tab', { name: 'Codex' }))
    expect(container.querySelector('.ow-scratch.open')).not.toBeNull()
  })
})
