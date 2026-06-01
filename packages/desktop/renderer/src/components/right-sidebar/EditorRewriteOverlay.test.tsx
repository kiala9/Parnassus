// @vitest-environment jsdom
import { afterEach, describe, it, expect } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { EditorRewriteOverlay } from './EditorRewriteOverlay'

afterEach(cleanup)

const rect = { top: 100, left: 100, width: 50, height: 20 }
const noop = () => {}

describe('EditorRewriteOverlay', () => {
  it('shows the model name alongside 生成中 while streaming', () => {
    render(
      <EditorRewriteOverlay
        rect={rect}
        phase="streaming"
        model="gpt-5"
        onStop={noop}
        onAccept={noop}
        onReject={noop}
        onRetry={noop}
      />,
    )
    expect(screen.getByText('生成中')).toBeInTheDocument()
    expect(screen.getByText('gpt-5')).toBeInTheDocument()
  })

  it('omits the model chip when no model is provided', () => {
    render(
      <EditorRewriteOverlay
        rect={rect}
        phase="streaming"
        onStop={noop}
        onAccept={noop}
        onReject={noop}
        onRetry={noop}
      />,
    )
    expect(screen.getByText('生成中')).toBeInTheDocument()
    expect(screen.queryByTestId('ed-rw-model')).toBeNull()
  })
})
