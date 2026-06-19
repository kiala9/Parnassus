// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { VariablesEditorTab } from './VariablesEditorTab'
import type { PromptVariable } from '@muses/writing-contracts'

const varRow = (name: string, required = false, description?: string, defaultValue?: string): PromptVariable => ({
  name,
  required,
  ...(description !== undefined ? { description } : {}),
  ...(defaultValue !== undefined ? { defaultValue } : {}),
})

afterEach(() => { cleanup() })

describe('VariablesEditorTab', () => {
  it('renders existing variables', () => {
    render(<VariablesEditorTab promptId="p1" variables={[varRow('选区', true, '选中文字')]} onSave={vi.fn()} />)
    expect(screen.getByDisplayValue('选区')).toBeTruthy()
    expect(screen.getByDisplayValue('选中文字')).toBeTruthy()
  })

  it('adds a new empty row when "添加变量" clicked', () => {
    render(<VariablesEditorTab promptId="p1" variables={[]} onSave={vi.fn()} />)
    fireEvent.click(screen.getByText(/添加变量/))
    expect(screen.getAllByPlaceholderText(/变量名/).length).toBe(1)
  })

  it('edits name field', () => {
    render(<VariablesEditorTab promptId="p1" variables={[varRow('旧名')]} onSave={vi.fn()} />)
    const nameInput = screen.getByDisplayValue('旧名')
    fireEvent.change(nameInput, { target: { value: '新名' } })
    expect(screen.getByDisplayValue('新名')).toBeTruthy()
  })

  it('calls onSave with updated variables when save clicked', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<VariablesEditorTab promptId="p1" variables={[varRow('选区', true)]} onSave={onSave} />)
    fireEvent.click(screen.getByText(/保存/))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('p1', [expect.objectContaining({ name: '选区', required: true })]))
  })

  it('disables save button during saving', async () => {
    let resolveSave: () => void
    const onSave = vi.fn().mockImplementation(() => new Promise<void>((r) => { resolveSave = r }))
    render(<VariablesEditorTab promptId="p1" variables={[varRow('x')]} onSave={onSave} />)
    fireEvent.click(screen.getByText(/保存/))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const saveBtn = screen.getByText(/保存中/)
    expect(saveBtn).toBeTruthy()
    resolveSave!()
  })

  it('re-enables save button and shows error when save rejects (bela #2)', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('save failed'))
    render(<VariablesEditorTab promptId="p1" variables={[varRow('x')]} onSave={onSave} />)
    fireEvent.click(screen.getByText(/保存/))
    await waitFor(() => expect(screen.getByText(/save failed/)).toBeTruthy())
    expect(screen.getByText(/保存/)).toBeTruthy()
    expect(screen.queryByText(/保存中/)).toBeNull()
  })

  it('resets draft when cancel clicked', () => {
    render(<VariablesEditorTab promptId="p1" variables={[varRow('旧名')]} onSave={vi.fn()} />)
    fireEvent.change(screen.getByDisplayValue('旧名'), { target: { value: '新名' } })
    fireEvent.click(screen.getByText(/取消/))
    expect(screen.getByDisplayValue('旧名')).toBeTruthy()
  })

  it('shows empty state with add button when no variables', () => {
    render(<VariablesEditorTab promptId="p1" variables={[]} onSave={vi.fn()} />)
    expect(screen.getByText(/无变量/)).toBeTruthy()
    expect(screen.getByText(/添加变量/)).toBeTruthy()
  })

  it('prevents save when variable name is empty (front-end validation)', async () => {
    const onSave = vi.fn()
    render(<VariablesEditorTab promptId="p1" variables={[{ name: '', required: false }]} onSave={onSave} />)
    fireEvent.click(screen.getByText(/保存/))
    await waitFor(() => expect(screen.getByText(/变量名不能为空/)).toBeTruthy())
    expect(onSave).not.toHaveBeenCalled()
  })

  it('deletes a variable row', () => {
    render(<VariablesEditorTab promptId="p1" variables={[varRow('a'), varRow('b')]} onSave={vi.fn()} />)
    const deleteBtns = screen.getAllByLabelText(/删除/)
    fireEvent.click(deleteBtns[0]!)
    expect(screen.queryByDisplayValue('a')).toBeNull()
    expect(screen.getByDisplayValue('b')).toBeTruthy()
  })

  it('can save empty array after deleting the last variable (bela #2)', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<VariablesEditorTab promptId="p1" variables={[varRow('only')]} onSave={onSave} />)
    // Delete the only row → draft is empty, but Save must still be available
    fireEvent.click(screen.getByLabelText(/删除/))
    expect(screen.getByText(/无变量/)).toBeTruthy()
    // Save button still present in the action bar
    fireEvent.click(screen.getByText(/保存/))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('p1', []))
  })

  it('can cancel after deleting the last variable (bela #2)', () => {
    render(<VariablesEditorTab promptId="p1" variables={[varRow('only')]} onSave={vi.fn()} />)
    fireEvent.click(screen.getByLabelText(/删除/))
    // Cancel button still present → resets draft
    fireEvent.click(screen.getByText(/取消/))
    expect(screen.getByDisplayValue('only')).toBeTruthy()
  })
})
