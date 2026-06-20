// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { PipelineCertGuardModal } from './PipelineCertGuardModal.js'
afterEach(cleanup)
describe('PipelineCertGuardModal', () => {
  it('wires the three actions', () => {
    const a = vi.fn(), b = vi.fn(), c = vi.fn()
    const { getByText } = render(<PipelineCertGuardModal chapter={2} onCertifyAndBegin={a} onBeginAnyway={b} onCancel={c} />)
    fireEvent.click(getByText('认证并进入')); expect(a).toHaveBeenCalledTimes(1)
    fireEvent.click(getByText('仍然进入'));   expect(b).toHaveBeenCalledTimes(1)
    fireEvent.click(getByText('取消'));       expect(c).toHaveBeenCalledTimes(1)
  })
  it('shows a chapter-specific title and an error when provided', () => {
    const { getByText } = render(<PipelineCertGuardModal chapter={5} onCertifyAndBegin={vi.fn()} onBeginAnyway={vi.fn()} onCancel={vi.fn()} error="必填 beat 缺失" />)
    expect(getByText(/第 5 章大纲尚未认证/)).toBeTruthy()
    expect(getByText('必填 beat 缺失')).toBeTruthy()
  })
})
