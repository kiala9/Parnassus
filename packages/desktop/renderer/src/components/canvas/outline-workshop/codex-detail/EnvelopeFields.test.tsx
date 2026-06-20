// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EnvelopeFields, type EnvelopeBase } from './EnvelopeFields.js'
import '../CodexDetail.css'

const base: EnvelopeBase = {
  aliases: ['沈三郎'],
  status: 'active',
  revealChapter: 0,
  tags: ['主角团'],
  description: '观风一脉末代传人',
  notes: '',
}

afterEach(() => cleanup())

describe('EnvelopeFields', () => {
  it('round-trips status via segmented control', () => {
    const onChange = vi.fn()
    render(<EnvelopeFields base={base} onChange={onChange} />)

    fireEvent.click(screen.getByRole('radio', { name: 'draft' }))
    expect(onChange).toHaveBeenCalledWith({ ...base, status: 'draft' })
  })

  it('round-trips revealChapter', () => {
    const onChange = vi.fn()
    render(<EnvelopeFields base={base} onChange={onChange} />)

    fireEvent.change(screen.getByLabelText(/揭示章/), { target: { value: '18' } })
    expect(onChange).toHaveBeenCalledWith({ ...base, revealChapter: 18 })
  })

  it('round-trips aliases and tags via ChipList', () => {
    const onChange = vi.fn()
    render(<EnvelopeFields base={base} onChange={onChange} />)

    const aliasInput = screen.getByRole('textbox', { name: '别名' })
    fireEvent.change(aliasInput, { target: { value: '观风者' } })
    fireEvent.keyDown(aliasInput, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith({
      ...base,
      aliases: ['沈三郎', '观风者'],
    })

    onChange.mockClear()
    const tagInput = screen.getByRole('textbox', { name: '标签' })
    fireEvent.change(tagInput, { target: { value: '观风一脉' } })
    fireEvent.keyDown(tagInput, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith({
      ...base,
      tags: ['主角团', '观风一脉'],
    })
  })
})
