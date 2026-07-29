// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { SynopsisEditCell } from './SynopsisEditCell'

afterEach(cleanup)

describe('SynopsisEditCell', () => {
  it('shows "添加简介" when synopsis is undefined', () => {
    render(<SynopsisEditCell entryId="entry-1" synopsis={undefined} onSave={vi.fn()} />)
    expect(screen.getByText('添加简介')).toBeTruthy()
  })

  it('shows synopsis text when provided', () => {
    render(<SynopsisEditCell entryId="entry-1" synopsis="一个少年的修仙之路" onSave={vi.fn()} />)
    expect(screen.getByText('一个少年的修仙之路')).toBeTruthy()
  })

  it('entering edit mode shows textarea', () => {
    render(<SynopsisEditCell entryId="entry-1" synopsis="旧简介" onSave={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑简介' }))
    expect(screen.getByRole('textbox')).toBeTruthy()
  })

  it('calls onSave with trimmed text when save button clicked', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<SynopsisEditCell entryId="entry-1" synopsis={undefined} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: '添加简介' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  新简介  ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存简介' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('新简介', 'author-save'))
  })

  it('Cmd+Enter saves', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<SynopsisEditCell entryId="entry-1" synopsis={undefined} onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: '添加简介' }))
    const textarea = screen.getByRole('textbox')
    fireEvent.change(textarea, { target: { value: '快捷键保存' } })
    fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('快捷键保存', 'author-save'))
  })

  it('Escape cancels editing', () => {
    render(<SynopsisEditCell entryId="entry-1" synopsis="旧简介" onSave={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑简介' }))
    expect(screen.getByRole('textbox')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('keeps a finalized pre-Chapter-1 synopsis read-only on the bookshelf', () => {
    render(
      <SynopsisEditCell
        entryId="entry-1"
        synopsis="已定稿简介"
        phase="pre-chapter-one"
        onSave={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', {
      name: '简介已随 Bible 定稿，请在 Story Frame 中修订',
    }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByText('在 Story Frame 中修订，采用后再更新定稿')).toBeTruthy()
  })

  it('marks an explicitly accepted V1 suggestion as migration', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(
      <SynopsisEditCell
        entryId="entry-1"
        synopsis=""
        phase="pre-chapter-one"
        suggestion={{ text: '旧 Story Frame 的首段建议', source: 'story-frame-v1' }}
        onSave={onSave}
      />,
    )
    fireEvent.click(screen.getByText('预览旧 Story Frame 迁移建议'))
    fireEvent.click(screen.getByRole('button', { name: '确认采用' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(
      '旧 Story Frame 的首段建议',
      'migration',
    ))
  })
})
