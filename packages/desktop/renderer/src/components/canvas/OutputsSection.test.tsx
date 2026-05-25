// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { OutputsSection } from './OutputsSection'

afterEach(() => {
  cleanup()
})

describe('OutputsSection', () => {
  it('renders nothing when outputs is empty', () => {
    const { container } = render(<OutputsSection outputs={[]} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders section header with count when outputs has items', () => {
    render(
      <OutputsSection
        outputs={[
          { filename: 'revision-2.md', sizeBytes: 1200, mtime: Date.now() - 3600000 },
        ]}
      />,
    )
    expect(screen.getByText('输出')).toBeInTheDocument()
    expect(screen.getByText('1')).toBeInTheDocument()
  })

  it('renders one row per output with filename and size', () => {
    render(
      <OutputsSection
        outputs={[
          { filename: 'revision-2.md', sizeBytes: 1200, mtime: Date.now() - 3600000 },
          { filename: 'rhythm-notes.md', sizeBytes: 400, mtime: Date.now() - 2700000 },
        ]}
      />,
    )
    expect(screen.getByText('revision-2.md')).toBeInTheDocument()
    expect(screen.getByText('rhythm-notes.md')).toBeInTheDocument()
    expect(screen.getByText(/1\.2 KB/)).toBeInTheDocument()
  })

  it('collapses and expands on header click', () => {
    const { container } = render(
      <OutputsSection
        outputs={[
          { filename: 'a.md', sizeBytes: 100, mtime: Date.now() },
        ]}
      />,
    )
    const header = container.querySelector('.outs-header') as HTMLElement
    expect(container.querySelector('.outs-body')).toBeInTheDocument()
    fireEvent.click(header)
    expect(container.querySelector('.outs-body')).not.toBeInTheDocument()
  })
})
