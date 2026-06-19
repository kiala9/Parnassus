// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { SynopsisEditCell } from './SynopsisEditCell'

afterEach(cleanup)

describe('SynopsisEditCell', () => {
  it('shows "添加简介" when synopsis is undefined', () => {
    render(<SynopsisEditCell synopsis={undefined} onSave={vi.fn()} />)
    expect(screen.getByText('添加简介')).toBeTruthy()
  })

  it('shows synopsis text when provided', () => {
    render(<SynopsisEditCell synopsis="一个少年的修仙之路" onSave={vi.fn()} />)
    expect(screen.getByText('一个少年的修仙之路')).toBeTruthy()
  })

  it('entering edit mode shows textarea', () => {
    render(<SynopsisEditCell synopsis="旧简介" onSave={vi.fn()} />)
    fireEvent.click(screen.getByTestId('synopsis-edit-cell'))
    expect(screen.getByRole('textbox')).toBeTruthy()
  })

  it('calls onSave with trimmed text when save button clicked', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<SynopsisEditCell synopsis={undefined} onSave={onSave} />)
    fireEvent.click(screen.getByTestId('synopsis-edit-cell'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  新简介  ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存简介' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('新简介'))
  })

  it('Cmd+Enter saves', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<SynopsisEditCell synopsis={undefined} onSave={onSave} />)
    fireEvent.click(screen.getByTestId('synopsis-edit-cell'))
    const textarea = screen.getByRole('textbox')
    fireEvent.change(textarea, { target: { value: '快捷键保存' } })
    fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('快捷键保存'))
  })

  it('Escape cancels editing', () => {
    render(<SynopsisEditCell synopsis="旧简介" onSave={vi.fn()} />)
    fireEvent.click(screen.getByTestId('synopsis-edit-cell'))
    expect(screen.getByRole('textbox')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})
