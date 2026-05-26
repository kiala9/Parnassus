// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { SettingsModal } from './SettingsModal'
import { AddCustomProviderModal } from './AddCustomProviderModal'

vi.mock('./ProviderList', () => ({
  ProviderList: () => <div data-testid="provider-list">list</div>
}))
vi.mock('./ProviderDetail', () => ({
  ProviderDetail: () => <div data-testid="provider-detail">detail</div>
}))
vi.mock('../../hooks/use-providers', () => ({
  useProviders: () => ({
    profiles: [],
    presets: [],
    add: vi.fn(async (p: { id: string }) => p),
  }),
}))

afterEach(() => {
  cleanup()
})

describe('SettingsModal shell', () => {
  it('renders nav with single Providers item', () => {
    const { container } = render(<SettingsModal onClose={() => {}} />)
    const navItem = container.querySelector('.settings-nav-label')
    expect(navItem).toBeDefined()
    expect(navItem?.textContent).toBe('Providers')

    // No other nav items in P4-1
    expect(screen.queryByText('提示词')).toBeNull()
    expect(screen.queryByText('Skills')).toBeNull()
  })

  it('renders version footer', () => {
    render(<SettingsModal onClose={() => {}} />)
    expect(screen.getByText(/Parnassus · v0.4 — preview/)).toBeDefined()
  })

  it('calls onClose on Escape key', () => {
    const onClose = vi.fn()
    render(<SettingsModal onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('calls onClose on backdrop mousedown', () => {
    const onClose = vi.fn()
    const { container } = render(<SettingsModal onClose={onClose} />)
    const backdrop = container.querySelector('.modal-backdrop')!
    fireEvent.mouseDown(backdrop)
    expect(onClose).toHaveBeenCalled()
  })

  it('renders ProviderList + ProviderDetail in body', () => {
    render(<SettingsModal onClose={() => {}} />)
    expect(screen.getByTestId('provider-list')).toBeDefined()
    expect(screen.getByTestId('provider-detail')).toBeDefined()
  })
})

describe('Nested modal isolation (P4-1 T9.6)', () => {
  it('AddCustomProviderModal Escape does not bubble to outer SettingsModal', async () => {
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    render(
      <>
        <SettingsModal onClose={outerClose} />
        <AddCustomProviderModal open onClose={innerClose} />
      </>,
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(innerClose).toHaveBeenCalled()
    expect(outerClose).not.toHaveBeenCalled()
  })

  it('AddCustomProviderModal backdrop click does not bubble to outer SettingsModal', () => {
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    render(
      <>
        <SettingsModal onClose={outerClose} />
        <AddCustomProviderModal open onClose={innerClose} />
      </>,
    )
    const innerBackdrop = document.querySelectorAll('.modal-backdrop')[1] as HTMLElement
    fireEvent.mouseDown(innerBackdrop)
    expect(innerClose).toHaveBeenCalled()
    expect(outerClose).not.toHaveBeenCalled()
  })
})
