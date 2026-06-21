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

  it('Notes textarea echoes onNotesChange on input', () => {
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

  it('disables the textarea when loading', () => {
    const { getByLabelText, getByRole } = render(
      <ScratchpadDrawer notes="" onNotesChange={vi.fn()} loading={true} />,
    )
    fireEvent.click(getByLabelText('展开 Scratchpad'))
    const textarea = getByRole('textbox') as HTMLTextAreaElement
    expect(textarea.disabled).toBe(true)
    expect(textarea.placeholder).toBe('加载中...')
  })
})
