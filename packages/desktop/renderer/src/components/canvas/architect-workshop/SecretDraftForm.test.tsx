// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SecretDraftForm,
  canApproveSecret,
  secretApprovalValidation,
  type SecretDraftData,
} from './SecretDraftForm.js'
import './codex-draft-panel.css'

afterEach(() => cleanup())

const base: SecretDraftData = {
  text: '真凶是王长老',
  secretKind: 'culprit',
  status: 'hidden',
  clues: [],
  authorApproved: false,
}

describe('SecretDraftForm', () => {
  it('renders secret fields and validation state', () => {
    render(<SecretDraftForm data={base} onChange={() => {}} />)
    expect(screen.getByTestId('secret-draft-form')).toBeInTheDocument()
    expect(screen.getByTestId('secret-text')).toHaveValue('真凶是王长老')
    expect(screen.getByTestId('secret-approval-validation')).toBeInTheDocument()
    const approval = screen.getByTestId('secret-author-approved')
    expect(approval).toHaveAttribute('role', 'switch')
    expect(approval).toHaveAttribute('aria-checked', 'false')
    expect(canApproveSecret(base)).toBe(false)
  })

  it('blocks authorApproved=true without revealSchedule', () => {
    const onChange = vi.fn()
    render(<SecretDraftForm data={base} onChange={onChange} />)
    const box = screen.getByTestId('secret-author-approved')
    expect(box).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(box)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('allows authorApproved only after non-empty revealSchedule', () => {
    const onChange = vi.fn()
    const { rerender } = render(<SecretDraftForm data={base} onChange={onChange} />)

    fireEvent.change(screen.getByTestId('secret-reveal-schedule'), {
      target: { value: '卷二中段' },
    })
    expect(onChange).toHaveBeenCalled()
    const withSchedule = onChange.mock.calls.at(-1)![0] as SecretDraftData
    expect(withSchedule.revealSchedule).toBe('卷二中段')
    expect(canApproveSecret(withSchedule)).toBe(true)

    rerender(
      <SecretDraftForm
        data={{ ...base, revealSchedule: '卷二中段' }}
        onChange={onChange}
      />,
    )
    const box = screen.getByTestId('secret-author-approved')
    expect(box).toHaveAttribute('aria-disabled', 'false')
    fireEvent.click(box)
    const approved = onChange.mock.calls.at(-1)![0] as SecretDraftData
    expect(approved.authorApproved).toBe(true)
  })

  it('clears authorApproved when revealSchedule is wiped', () => {
    const onChange = vi.fn()
    render(
      <SecretDraftForm
        data={{ ...base, revealSchedule: '卷二', authorApproved: true }}
        onChange={onChange}
      />,
    )
    fireEvent.change(screen.getByTestId('secret-reveal-schedule'), {
      target: { value: '  ' },
    })
    const next = onChange.mock.calls.at(-1)![0] as SecretDraftData
    expect(next.authorApproved).toBe(false)
  })

  it('secretApprovalValidation exposes invalid approved-without-schedule', () => {
    const v = secretApprovalValidation({
      authorApproved: true,
      revealSchedule: '',
    })
    expect(v.ok).toBe(false)
    expect(v.message).toMatch(/revealSchedule/)
  })

  it('readOnly/disabled locks controls and never fires onChange', () => {
    const onChange = vi.fn()
    render(
      <SecretDraftForm
        data={{ ...base, revealSchedule: '卷二中段' }}
        onChange={onChange}
        readOnly
      />,
    )
    expect(screen.getByTestId('secret-draft-form')).toHaveAttribute(
      'data-readonly',
      'true',
    )
    expect(screen.getByTestId('secret-text')).toBeDisabled()
    expect(screen.getByTestId('secret-reveal-schedule')).toBeDisabled()
    expect(screen.getByTestId('secret-author-approved')).toHaveAttribute(
      'aria-disabled',
      'true',
    )

    fireEvent.change(screen.getByTestId('secret-text'), {
      target: { value: '改写' },
    })
    fireEvent.change(screen.getByTestId('secret-reveal-schedule'), {
      target: { value: '卷三' },
    })
    fireEvent.click(screen.getByTestId('secret-author-approved'))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('useId prefixes keep two simultaneous forms independent', () => {
    const { container } = render(
      <>
        <SecretDraftForm data={base} onChange={() => {}} />
        <SecretDraftForm
          data={{ ...base, text: '另一条', secretKind: 'identity' }}
          onChange={() => {}}
        />
      </>,
    )
    const forms = container.querySelectorAll('[data-testid="secret-draft-form"]')
    expect(forms).toHaveLength(2)
    const idA = forms[0]!.getAttribute('data-instance-id')
    const idB = forms[1]!.getAttribute('data-instance-id')
    expect(idA).toBeTruthy()
    expect(idB).toBeTruthy()
    expect(idA).not.toBe(idB)

    const textAreas = container.querySelectorAll('[data-testid="secret-text"]')
    expect(textAreas[0]!.id).toContain(idA!)
    expect(textAreas[1]!.id).toContain(idB!)
    expect(textAreas[0]!.id).not.toBe(textAreas[1]!.id)

    const labelA = container.querySelector(`label[for="${textAreas[0]!.id}"]`)
    const labelB = container.querySelector(`label[for="${textAreas[1]!.id}"]`)
    expect(labelA).toBeTruthy()
    expect(labelB).toBeTruthy()
  })

  it('places decision controls (kind/status/schedule/approval) before the long text', () => {
    render(<SecretDraftForm data={base} onChange={() => {}} />)
    const form = screen.getByTestId('secret-draft-form')
    const ids = [
      'secret-kind',
      'secret-status',
      'secret-reveal-schedule',
      'secret-author-approved',
      'secret-text',
    ]
    const els = ids.map((id) => {
      const el = form.querySelector(`[data-testid="${id}"]`)
      expect(el, `missing ${id}`).toBeTruthy()
      return el!
    })
    for (let i = 0; i < els.length - 1; i++) {
      const rel = els[i]!.compareDocumentPosition(els[i + 1]!)
      expect(
        rel & Node.DOCUMENT_POSITION_FOLLOWING,
        `${ids[i]} should render before ${ids[i + 1]}`,
      ).toBeTruthy()
    }
  })
})
