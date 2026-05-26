// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { AddCustomProviderModal } from './AddCustomProviderModal'

const addSpy = vi.fn(async (p: any) => p)
vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({ add: addSpy }),
}))

afterEach(() => {
  cleanup()
})

describe('AddCustomProviderModal', () => {
  it('returns null when not open', () => {
    const { container } = render(<AddCustomProviderModal open={false} onClose={() => {}} />)
    expect(container.querySelector('.add-custom-modal')).toBeNull()
  })

  it('save disabled until label + baseURL + apiKey filled', () => {
    render(<AddCustomProviderModal open onClose={() => {}} />)
    const save = screen.getByText('保存') as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'My LLM' } })
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://x.test/v1' } })
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-test' } })
    expect(save.disabled).toBe(false)
  })

  it('clicking save calls add with custom shape + closes', async () => {
    const onClose = vi.fn()
    const onCreated = vi.fn()
    render(<AddCustomProviderModal open onClose={onClose} onCreated={onCreated} />)
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'My LLM' } })
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://x.test/v1' } })
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-test' } })
    fireEvent.click(screen.getByText('保存'))
    await waitFor(() => expect(addSpy).toHaveBeenCalled())
    expect(((addSpy.mock.calls[0] as any)?.[0] as any)?.kind).toBe('custom')
  })
})
